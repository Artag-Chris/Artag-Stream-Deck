import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { MacroItem, MacroRunEvent, MacrosState } from '@artag/contracts';
import { MacrosModule } from '../src/application/modules/macros/MacrosModule.js';
import type {
  ExecuteMacroResult,
  MacrosPort,
  SaveMacroInput,
} from '../src/domain/ports/out/MacrosPort.js';
import { LocalMacrosAdapter } from '../src/infrastructure/adapters/out/macros/LocalMacrosAdapter.js';

function createMockPort() {
  let counter = 0;
  let macros: MacroItem[] = [];
  let recentRuns: MacroRunEvent[] = [];
  let runError: string | null = null;

  const port: MacrosPort = {
    async getSnapshot(): Promise<MacrosState> {
      return {
        macros: macros.map((m) => ({ ...m, args: [...m.args] })),
        recentRuns: [...recentRuns],
        updatedAt: Date.now(),
      };
    },
    async saveMacro(input: SaveMacroInput): Promise<MacroItem> {
      const now = Date.now();
      const existingIdx = input.id ? macros.findIndex((m) => m.id === input.id) : -1;
      const existing = existingIdx >= 0 ? macros[existingIdx] : undefined;
      const macro: MacroItem = {
        id: input.id || existing?.id || `macro_${++counter}`,
        name: input.name,
        subtitle: input.subtitle || 'Abrir aplicación',
        icon: input.icon || 'rocket',
        color: input.color || '#f59e0b',
        kind: input.kind,
        target: input.target,
        args: input.args ? [...input.args] : [],
        workingDir: input.workingDir || '',
        createdAt: existing?.createdAt || now,
        updatedAt: now,
        runCount: existing?.runCount || 0,
        lastRunAt: existing?.lastRunAt || 0,
      };
      if (existingIdx >= 0) macros[existingIdx] = macro;
      else macros.push(macro);
      return macro;
    },
    async deleteMacro(id: string): Promise<void> {
      macros = macros.filter((m) => m.id !== id);
    },
    async reorderMacros(ids: string[]): Promise<void> {
      const byId = new Map(macros.map((m) => [m.id, m]));
      const ordered: MacroItem[] = [];
      for (const id of ids) {
        const found = byId.get(id);
        if (found) {
          ordered.push(found);
          byId.delete(id);
        }
      }
      macros = [...ordered, ...byId.values()];
    },
    async runMacro(macro: MacroItem): Promise<ExecuteMacroResult> {
      const at = Date.now();
      const result: ExecuteMacroResult = runError
        ? { ok: false, error: runError }
        : { ok: true, message: `Abriendo ${macro.name}` };
      recentRuns = [
        {
          id: `run_${at}_${recentRuns.length}`,
          macroId: macro.id,
          macroName: macro.name,
          success: result.ok,
          message: result.ok ? result.message || 'Ejecutado' : result.error || 'Error',
          at,
        },
        ...recentRuns,
      ];
      macros = macros.map((m) =>
        m.id === macro.id ? { ...m, runCount: m.runCount + 1, lastRunAt: at } : m
      );
      return result;
    },
    dispose() {},
  };

  return {
    port,
    setRunError(message: string | null) {
      runError = message;
    },
  };
}

test('MacrosModule: save, validate, run, reorder, delete and notify subscribers', async () => {
  const mock = createMockPort();
  const mod = new MacrosModule(mock.port, false);

  const states: MacrosState[] = [];
  const unsub = mod.subscribe((st) => states.push(st as MacrosState));

  const openRes = await mod.onOpen();
  assert.equal(openRes.ok, true);
  assert.match(openRes.message || '', /primer botón/i);

  const badName = await mod.executeAction('save_macro', {
    name: '',
    kind: 'url',
    target: 'https://google.com',
  });
  assert.equal(badName.ok, false);

  const badKind = await mod.executeAction('save_macro', {
    name: 'Raro',
    kind: 'shell',
    target: 'calc.exe',
  });
  assert.equal(badKind.ok, false);

  const badTarget = await mod.executeAction('save_macro', {
    name: 'Sin destino',
    kind: 'url',
    target: '   ',
  });
  assert.equal(badTarget.ok, false);

  const urlRes = await mod.executeAction('save_macro', {
    name: 'Google',
    kind: 'url',
    target: 'https://google.com',
    icon: 'globe',
    color: '#38bdf8',
  });
  assert.equal(urlRes.ok, true);
  assert.equal(mod.getState().macros.length, 1);
  const googleId = mod.getState().macros[0].id;

  const appRes = await mod.executeAction('save_macro', {
    name: 'Bloc de notas',
    kind: 'app',
    target: 'notepad.exe',
    args: ['--demo', ''],
  });
  assert.equal(appRes.ok, true);
  assert.equal(mod.getState().macros.length, 2);
  assert.deepEqual(mod.getState().macros[1].args, ['--demo']);
  const notepadId = mod.getState().macros[1].id;

  // Edit existing macro (same id updates instead of duplicating)
  await mod.executeAction('save_macro', {
    id: googleId,
    name: 'Google Search',
    kind: 'url',
    target: 'https://google.com/search',
  });
  assert.equal(mod.getState().macros.length, 2);
  assert.equal(mod.getState().macros[0].name, 'Google Search');

  const runRes = await mod.executeAction('run_macro', { id: googleId });
  assert.equal(runRes.ok, true);
  assert.equal(mod.getState().macros.find((m) => m.id === googleId)?.runCount, 1);
  assert.equal(mod.getState().recentRuns.length, 1);
  assert.equal(mod.getState().recentRuns[0].success, true);

  mock.setRunError('No se encontró el programa');
  const failRun = await mod.executeAction('run_macro', { id: notepadId });
  assert.equal(failRun.ok, false);
  assert.equal(mod.getState().recentRuns[0].success, false);
  assert.match(mod.getState().recentRuns[0].message, /No se encontró/);

  const missingRun = await mod.executeAction('run_macro', { id: 'no_existe' });
  assert.equal(missingRun.ok, false);

  const reorderRes = await mod.executeAction('reorder_macros', {
    ids: [notepadId, googleId],
  });
  assert.equal(reorderRes.ok, true);
  assert.equal(mod.getState().macros[0].id, notepadId);
  assert.equal(mod.getState().macros[1].id, googleId);

  const delRes = await mod.executeAction('delete_macro', { id: googleId });
  assert.equal(delRes.ok, true);
  assert.equal(mod.getState().macros.length, 1);
  assert.equal(mod.getState().macros[0].id, notepadId);

  const unknown = await mod.executeAction('accion_rara');
  assert.equal(unknown.ok, false);

  assert.ok(states.length >= 6);

  unsub();
  mod.dispose();
});

test('LocalMacrosAdapter: persists, normalizes, updates, reorders and deletes macros', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'artag-macros-'));
  const storePath = path.join(dir, 'macros.json');

  try {
    const adapter = new LocalMacrosAdapter(storePath);

    const created = await adapter.saveMacro({
      name: '  Google  ',
      kind: 'url',
      target: ' https://google.com ',
      icon: 'bad icon!',
      color: 'not-a-color',
    });
    assert.equal(created.name, 'Google');
    assert.equal(created.target, 'https://google.com');
    assert.equal(created.subtitle, 'Abrir sitio web');
    assert.equal(created.icon, 'rocket');
    assert.equal(created.color, '#f59e0b');
    assert.ok(created.id.startsWith('macro_'));

    const second = await adapter.saveMacro({
      name: 'Notas',
      kind: 'app',
      target: 'notepad.exe',
      icon: 'terminal',
      color: '#10b981',
      args: ['uno', 'dos'],
    });
    assert.equal(second.icon, 'terminal');
    assert.equal(second.color, '#10b981');
    assert.deepEqual(second.args, ['uno', 'dos']);

    const updated = await adapter.saveMacro({
      id: created.id,
      name: 'Google España',
      kind: 'url',
      target: 'https://google.es',
    });
    assert.equal(updated.id, created.id);
    assert.equal(updated.createdAt, created.createdAt);
    assert.equal(updated.name, 'Google España');

    let snap = await adapter.getSnapshot();
    assert.equal(snap.macros.length, 2);

    await adapter.reorderMacros([second.id, created.id]);
    snap = await adapter.getSnapshot();
    assert.equal(snap.macros[0].id, second.id);
    assert.equal(snap.macros[1].id, created.id);

    await adapter.deleteMacro(created.id);

    // New instance reloads persisted data from disk
    const reloaded = new LocalMacrosAdapter(storePath);
    const snap2 = await reloaded.getSnapshot();
    assert.equal(snap2.macros.length, 1);
    assert.equal(snap2.macros[0].id, second.id);
    assert.deepEqual(snap2.macros[0].args, ['uno', 'dos']);

    adapter.dispose();
    reloaded.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('LocalMacrosAdapter: rejects invalid targets without launching processes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'artag-macros-invalid-'));
  const storePath = path.join(dir, 'macros.json');

  try {
    const adapter = new LocalMacrosAdapter(storePath);

    const badUrl = await adapter.saveMacro({
      name: 'URL inválida',
      kind: 'url',
      target: 'no-es-una-url',
    });
    const urlRes = await adapter.runMacro(badUrl);
    assert.equal(urlRes.ok, false);
    assert.match(urlRes.error || '', /URL inválida/i);

    const badHotkey = await adapter.saveMacro({
      name: 'Atajo inválido',
      kind: 'hotkey',
      target: 'ctrl+tecla_rara',
    });
    const hotkeyRes = await adapter.runMacro(badHotkey);
    assert.equal(hotkeyRes.ok, false);
    assert.match(hotkeyRes.error || '', /Tecla no soportada/i);

    const missingFolder = await adapter.saveMacro({
      name: 'Carpeta inexistente',
      kind: 'folder',
      target: path.join(dir, 'no-existe'),
    });
    const folderRes = await adapter.runMacro(missingFolder);
    assert.equal(folderRes.ok, false);
    assert.match(folderRes.error || '', /carpeta no existe/i);

    const snap = await adapter.getSnapshot();
    assert.equal(snap.recentRuns.length, 3);
    assert.ok(snap.recentRuns.every((run) => run.success === false));
    assert.equal(snap.macros.find((m) => m.id === badUrl.id)?.runCount, 1);

    adapter.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
