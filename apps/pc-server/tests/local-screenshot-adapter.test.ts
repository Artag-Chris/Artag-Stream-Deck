import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { LocalScreenshotAdapter } from '../src/infrastructure/adapters/out/system/LocalScreenshotAdapter.js';

const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'artag-shots-'));
}

test('LocalScreenshotAdapter lists PNG captures with dimensions and resolves thumbnails', async () => {
  const dir = makeTempDir();
  try {
    const png = Buffer.from(PNG_1X1_BASE64, 'base64');
    fs.writeFileSync(path.join(dir, 'shot_20261219_101010_001_001.png'), png);
    fs.writeFileSync(path.join(dir, 'shot_20261219_101010_001_001.thumb.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignorar');
    fs.writeFileSync(path.join(dir, 'evil..name.png'), png);

    const adapter = new LocalScreenshotAdapter({ directory: dir });
    const shots = await adapter.list(10);
    assert.equal(shots.length, 1);
    for (const shot of shots) {
      assert.equal(shot.width, 1);
      assert.equal(shot.height, 1);
      assert.ok(shot.id.startsWith('shot_'));
    }
    const main = shots.find((s) => s.id === 'shot_20261219_101010_001_001.png');
    assert.ok(main);
    assert.equal(main.thumbId, 'shot_20261219_101010_001_001.thumb.jpg');

    const full = await adapter.read('shot_20261219_101010_001_001.png');
    assert.ok(full);
    assert.equal(full.contentType, 'image/png');
    assert.equal(full.data.byteLength, png.byteLength);

    const thumb = await adapter.read('shot_20261219_101010_001_001.thumb.jpg');
    assert.ok(thumb);
    assert.equal(thumb.contentType, 'image/jpeg');

    // Ids no seguros nunca salen del directorio
    assert.equal(await adapter.read('../evil.png'), null);
    assert.equal(await adapter.read('..\\evil.png'), null);
    assert.equal(await adapter.read('shot.png'), null);
    assert.equal(await adapter.read('no-existe.png'), null);

    // La papelera no debe listar archivos con puntos dobles ni nombres raros
    const listedIds = shots.map((s) => s.id);
    assert.ok(!listedIds.some((id) => id.includes('..')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
