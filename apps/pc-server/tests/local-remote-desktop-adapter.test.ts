import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESKTOP_KEY_CODES,
  LocalRemoteDesktopAdapter,
  parseJpegSize,
} from '../src/infrastructure/adapters/out/system/LocalRemoteDesktopAdapter.js';

test('parseJpegSize reads dimensions from a SOF0 segment', () => {
  // SOI + APP0 vacío + SOF0 (alto 720, ancho 1280) + EOI
  const jpeg = Buffer.from([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x02, 0xd0, 0x05, 0x00, 0x01, 0x01, 0x11, 0x00,
    0xff, 0xd9,
  ]);
  assert.deepEqual(parseJpegSize(jpeg), { width: 1280, height: 720 });
  assert.deepEqual(parseJpegSize(Buffer.from([0xff, 0xd8, 0xff, 0xd9])), { width: 0, height: 0 });
});

test('DESKTOP_KEY_CODES only exposes whitelisted Windows virtual keys', () => {
  assert.equal(DESKTOP_KEY_CODES.enter.vk, 0x0d);
  assert.equal(DESKTOP_KEY_CODES.esc.vk, 0x1b);
  assert.equal(DESKTOP_KEY_CODES.ctrl_v.vk, 0x56);
  assert.equal(DESKTOP_KEY_CODES.ctrl_v.mod, 0x11);
});

test('LocalRemoteDesktopAdapter rejects invalid input before touching PowerShell', async () => {
  const adapter = new LocalRemoteDesktopAdapter({ ffmpegPath: 'ffmpeg-no-existe.exe' });
  try {
    await assert.rejects(() => adapter.movePointer(Number.NaN, 0.5), /X inválida/);
    await assert.rejects(() => adapter.movePointer(0.5, Number.POSITIVE_INFINITY), /Y inválida/);
    await assert.rejects(() => adapter.pressKey('tecla_inventada'), /no soportada/i);
    await assert.rejects(() => adapter.typeText(''), /Texto vacío/);
    await assert.rejects(() => adapter.typeText('x'.repeat(400)), /demasiado largo/i);
    await assert.rejects(() => adapter.scroll(0.5, 0.5, Number.NaN), /Delta/);
    await assert.rejects(() => adapter.scroll(0.5, 0.5, 0), /inválido/i);
  } finally {
    adapter.dispose();
  }
});
