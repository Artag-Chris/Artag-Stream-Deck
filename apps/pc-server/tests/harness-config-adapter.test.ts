import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { LocalHarnessConfigAdapter } from '../src/infrastructure/adapters/out/agents/LocalHarnessConfigAdapter.js';
import { LocalAgentAnnotationsAdapter } from '../src/infrastructure/adapters/out/agents/LocalAgentAnnotationsAdapter.js';

function tempDir(t: TestContext, prefix = 'artag-harness-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test('LocalHarnessConfigAdapter expone campos, defaults y valores normalizados', (t) => {
  const baseDir = tempDir(t);
  const homeDir = tempDir(t, 'artag-home-');
  const adapter = new LocalHarnessConfigAdapter({ baseDir, homeDir });

  assert.ok(adapter.getFields('antigravity').some((f) => f.key === 'model' && f.type === 'select'));
  assert.ok(adapter.getFields('opencode').some((f) => f.key === 'password' && f.type === 'password'));
  assert.deepEqual(adapter.getFields('desconocido'), []);

  const ag = adapter.get('antigravity');
  assert.equal(ag.values.enabled, true);
  assert.equal(ag.values.model, 'flash');
  assert.equal(ag.values.pollIntervalMs, 2500);
  assert.equal(ag.values.processName, 'Antigravity');
  assert.equal(ag.values.brainDir, path.join(homeDir, '.gemini', 'antigravity', 'brain'));
  assert.equal('csrfToken' in ag.values, false);
  assert.equal(ag.secretsSet.csrfToken, false);
  assert.equal(adapter.getSecret('antigravity', 'csrfToken'), '');
  assert.equal(adapter.getSecret('antigravity', 'model'), '');

  const oc = adapter.get('opencode');
  assert.equal(oc.values.enabled, true);
  assert.equal(oc.values.mode, 'auto');
  assert.equal(oc.values.port, 4096);
  assert.equal(oc.values.delivery, 'steer');
  assert.equal(oc.values.autoStart, false);
  assert.equal(oc.secretsSet.password, false);

  // Valores corruptos en disco se ignoran y se usan defaults.
  fs.writeFileSync(
    path.join(baseDir, 'harnesses.json'),
    JSON.stringify({
      version: 1,
      harnesses: {
        antigravity: { model: 'modelo-inexistente', pollIntervalMs: 'abc', enabled: 'true' },
      },
    }),
    'utf8'
  );
  const reloaded = new LocalHarnessConfigAdapter({ baseDir, homeDir }).get('antigravity');
  assert.equal(reloaded.values.model, 'flash');
  assert.equal(reloaded.values.pollIntervalMs, 2500);
  assert.equal(reloaded.values.enabled, true);
});

test('LocalHarnessConfigAdapter valida y persiste cambios de configuración', (t) => {
  const baseDir = tempDir(t);
  const homeDir = tempDir(t, 'artag-home-');
  const adapter = new LocalHarnessConfigAdapter({ baseDir, homeDir });

  let res = adapter.update('antigravity', {
    model: 'pro',
    pollIntervalMs: 5000,
    remoteAddress: '127.0.0.1:12\n34',
    enabled: false,
    claveDesconocida: 'ignorada',
  });
  assert.equal(res.error, undefined);
  assert.equal(res.changed, true);
  assert.equal(res.snapshot.values.model, 'pro');
  assert.equal(res.snapshot.values.pollIntervalMs, 5000);
  assert.equal(res.snapshot.values.remoteAddress, '127.0.0.1:1234');
  assert.equal(res.snapshot.values.enabled, false);

  // Persistencia entre instancias.
  const again = new LocalHarnessConfigAdapter({ baseDir, homeDir }).get('antigravity');
  assert.equal(again.values.model, 'pro');
  assert.equal(again.values.pollIntervalMs, 5000);
  assert.equal(again.values.enabled, false);

  // Sin cambios reales.
  res = adapter.update('antigravity', { model: 'pro' });
  assert.equal(res.changed, false);
  assert.equal(res.error, undefined);
  res = adapter.update('antigravity', {});
  assert.equal(res.changed, false);

  // Validaciones.
  const invalidCases: Array<Record<string, unknown>> = [
    { pollIntervalMs: 100 },
    { pollIntervalMs: 60001 },
    { pollIntervalMs: 'abc' },
    { enabled: 'quizás' },
    { model: 'gpt-5' },
  ];
  for (const patch of invalidCases) {
    res = adapter.update('antigravity', patch);
    assert.ok(res.error, `esperaba error para ${JSON.stringify(patch)}`);
    assert.equal(res.changed, false);
  }
  res = adapter.update('antigravity', { projectId: 'x'.repeat(5000) });
  assert.ok(res.error);
  assert.equal(res.changed, false);

  // Un error a mitad del patch no persiste cambios parciales.
  res = adapter.update('antigravity', { projectId: 'nuevo', pollIntervalMs: 999999 });
  assert.ok(res.error);
  assert.equal(adapter.get('antigravity').values.projectId, '');

  // Booleans como texto/número se aceptan.
  res = adapter.update('antigravity', { enabled: 'true' });
  assert.equal(res.error, undefined);
  assert.equal(res.snapshot.values.enabled, true);
  res = adapter.update('opencode', { autoStart: 1 });
  assert.equal(res.error, undefined);
  assert.equal(res.snapshot.values.autoStart, true);

  // Selects dinámicos (modelo/agente de OpenCode) admiten cualquier texto razonable.
  res = adapter.update('opencode', { model: 'openai::gpt-5', agent: 'plan', mode: 'url' });
  assert.equal(res.error, undefined);
  assert.equal(res.snapshot.values.model, 'openai::gpt-5');
  assert.equal(res.snapshot.values.agent, 'plan');
  assert.equal(res.snapshot.values.mode, 'url');
  res = adapter.update('opencode', { mode: 'inventado' });
  assert.ok(res.error);
  res = adapter.update('opencode', { model: 'm'.repeat(600) });
  assert.ok(res.error);

  // Harness desconocido.
  res = adapter.update('desconocido', { enabled: true });
  assert.ok(res.error);
  assert.equal(res.changed, false);

  // URL sin caracteres de control.
  res = adapter.update('opencode', { url: 'http://127.0.0.1:28894\r\n' });
  assert.equal(res.error, undefined);
  assert.equal(res.snapshot.values.url, 'http://127.0.0.1:28894');
});

test('LocalHarnessConfigAdapter guarda secretos aparte, los enmascara y soporta __clear__', (t) => {
  const baseDir = tempDir(t);
  const homeDir = tempDir(t, 'artag-home-');
  const adapter = new LocalHarnessConfigAdapter({ baseDir, homeDir });

  const res = adapter.update('opencode', { password: '  s3cr3t-local  ' });
  assert.equal(res.error, undefined);
  assert.equal(res.changed, true);
  assert.equal(res.snapshot.secretsSet.password, true);
  assert.equal('password' in res.snapshot.values, false);
  assert.equal(JSON.stringify(res.snapshot).includes('s3cr3t-local'), false);
  assert.equal(adapter.getSecret('opencode', 'password'), 's3cr3t-local');
  assert.equal(adapter.getSecret('opencode', 'model'), '');

  const configPath = path.join(baseDir, 'harnesses.json');
  const secretsPath = path.join(baseDir, 'harness-secrets.json');
  // Guardar solo el secreto no crea ni escribe el archivo de configuración no secreta.
  assert.equal(fs.existsSync(configPath), false);
  const secretsFile = JSON.parse(fs.readFileSync(secretsPath, 'utf8')) as {
    harnesses?: Record<string, Record<string, string>>;
  };
  assert.equal(secretsFile.harnesses?.opencode?.password, 's3cr3t-local');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(secretsPath).mode & 0o777, 0o600);
  }

  // Vacío o espacios conservan el secreto actual.
  const keep = adapter.update('opencode', { password: '   ' });
  assert.equal(keep.changed, false);
  assert.equal(adapter.getSecret('opencode', 'password'), 's3cr3t-local');

  // Secreto demasiado largo.
  const tooLong = adapter.update('opencode', { password: 'x'.repeat(4097) });
  assert.ok(tooLong.error);
  assert.equal(adapter.getSecret('opencode', 'password'), 's3cr3t-local');

  // __clear__ elimina el secreto guardado.
  const cleared = adapter.update('opencode', { password: '__clear__' });
  assert.equal(cleared.error, undefined);
  assert.equal(cleared.changed, true);
  assert.equal(cleared.snapshot.secretsSet.password, false);
  assert.equal(adapter.getSecret('opencode', 'password'), '');
  const secretsAfter = JSON.parse(fs.readFileSync(secretsPath, 'utf8')) as {
    harnesses?: Record<string, unknown>;
  };
  assert.equal(secretsAfter.harnesses?.opencode, undefined);

  // Secretos por harness no se mezclan.
  adapter.update('antigravity', { csrfToken: 'csrf-ag' });
  adapter.update('opencode', { password: 'pw-oc' });
  assert.equal(adapter.getSecret('antigravity', 'csrfToken'), 'csrf-ag');
  assert.equal(adapter.getSecret('antigravity', 'password'), '');
  assert.equal(adapter.getSecret('opencode', 'csrfToken'), '');
  assert.equal(adapter.getSecret('opencode', 'password'), 'pw-oc');
  assert.equal(adapter.get('antigravity').secretsSet.csrfToken, true);
  assert.equal(adapter.get('opencode').secretsSet.password, true);
  assert.equal(adapter.get('antigravity').secretsSet.password, undefined);
});

test('LocalAgentAnnotationsAdapter persiste anotaciones por harness y conversación', (t) => {
  const baseDir = tempDir(t, 'artag-ann-');
  const adapter = new LocalAgentAnnotationsAdapter({ baseDir });

  assert.equal(adapter.get('opencode', 's1'), undefined);
  assert.deepEqual(adapter.set('opencode', 's1', { pinned: true }), { pinned: true });
  assert.deepEqual(adapter.set('opencode', 's1', { starred: true }), { pinned: true, starred: true });
  assert.deepEqual(adapter.set('opencode', 's1', { archived: false }), {
    pinned: true,
    starred: true,
    archived: false,
  });

  // Aislado por harness aunque coincida el ID de conversación.
  assert.equal(adapter.get('antigravity', 's1'), undefined);
  assert.deepEqual(adapter.set('antigravity', 's1', { archived: true }), { archived: true });
  assert.deepEqual(adapter.get('opencode', 's1'), {
    pinned: true,
    starred: true,
    archived: false,
  });

  // Patch vacío sobre una entrada existente no la altera.
  assert.deepEqual(adapter.set('opencode', 's1', {}), {
    pinned: true,
    starred: true,
    archived: false,
  });
  // Patch vacío sobre una conversación nueva no crea entrada.
  assert.deepEqual(adapter.set('opencode', 'nueva', {}), {});
  assert.equal(adapter.get('opencode', 'nueva'), undefined);

  // Persistencia y recarga desde disco.
  const filePath = path.join(baseDir, 'harness-annotations.json');
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
    version?: number;
    items?: Record<string, unknown>;
  };
  assert.equal(parsed.version, 1);
  assert.deepEqual(Object.keys(parsed.items || {}).sort(), ['antigravity:s1', 'opencode:s1']);

  const reloaded = new LocalAgentAnnotationsAdapter({ baseDir });
  assert.deepEqual(reloaded.get('opencode', 's1'), {
    pinned: true,
    starred: true,
    archived: false,
  });
  assert.deepEqual(reloaded.get('antigravity', 's1'), { archived: true });

  // El valor devuelto es una copia (no muta la caché interna).
  const copy = reloaded.get('opencode', 's1');
  if (copy) copy.pinned = false;
  assert.equal(reloaded.get('opencode', 's1')?.pinned, true);

  // Archivo corrupto o con entradas inválidas se degrada sin romper.
  fs.writeFileSync(filePath, '{no es json', 'utf8');
  const broken = new LocalAgentAnnotationsAdapter({ baseDir });
  assert.equal(broken.get('opencode', 's1'), undefined);
  fs.writeFileSync(
    filePath,
    JSON.stringify({
      version: 1,
      items: {
        'opencode:s2': { pinned: 'sí', starred: true, archived: 0 },
        'opencode:s3': null,
      },
    }),
    'utf8'
  );
  const partial = new LocalAgentAnnotationsAdapter({ baseDir });
  assert.deepEqual(partial.get('opencode', 's2'), { starred: true });
  assert.equal(partial.get('opencode', 's3'), undefined);
});
