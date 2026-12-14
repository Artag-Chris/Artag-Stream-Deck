import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { LocalAuthAdapter } from '../src/infrastructure/adapters/out/auth/LocalAuthAdapter.js';

function makeTempStore(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'artag-auth-test-'));
  return path.join(dir, 'auth.json');
}

describe('LocalAuthAdapter', () => {
  it('generates an initial 6-digit pairing code when no devices are paired', () => {
    const storePath = makeTempStore();
    const auth = new LocalAuthAdapter({ storePath, envToken: '', allowInsecureDev: false });

    assert.equal(auth.isAuthRequired(), true);
    const active = auth.getActivePairingCode();
    assert.ok(active !== null);
    assert.match(active.code, /^\d{6}$/);
  });

  it('pairs a device with a one-time code, verifies its token, and persists hashed tokens only', () => {
    const storePath = makeTempStore();
    const auth = new LocalAuthAdapter({ storePath, envToken: '', allowInsecureDev: false });
    const code = auth.getActivePairingCode()!.code;

    const paired = auth.redeemPairingCode(code, 'Pixel 9 Pro', '192.168.80.50');
    assert.equal(paired.ok, true);
    if (!paired.ok) return;

    assert.ok(paired.token.length >= 64);
    assert.equal(auth.verifyToken(paired.token)?.name, 'Pixel 9 Pro');
    assert.equal(auth.verifyToken('invalid-token'), null);

    // El código es de un solo uso
    const secondTry = auth.redeemPairingCode(code, 'Otro', '192.168.80.50');
    assert.equal(secondTry.ok, false);

    // El token en texto plano NO debe guardarse en disco
    const rawFile = fs.readFileSync(storePath, 'utf8');
    assert.ok(!rawFile.includes(paired.token));

    // Recarga desde disco y sigue funcionando
    const reloaded = new LocalAuthAdapter({ storePath, envToken: '', allowInsecureDev: false });
    assert.equal(reloaded.verifyToken(paired.token)?.name, 'Pixel 9 Pro');

    // Revocar dispositivo invalida el token
    assert.equal(reloaded.revokeDevice(paired.device.id), true);
    assert.equal(reloaded.verifyToken(paired.token), null);
  });

  it('rate-limits repeated invalid pairing attempts from the same IP', () => {
    const storePath = makeTempStore();
    const auth = new LocalAuthAdapter({ storePath, envToken: '', allowInsecureDev: false });

    for (let i = 0; i < 5; i++) {
      const res = auth.redeemPairingCode('000000', 'Attacker', '10.0.0.99');
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.status, 401);
    }

    const blocked = auth.redeemPairingCode('000000', 'Attacker', '10.0.0.99');
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.status, 429);
  });
});
