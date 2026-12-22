import test from 'node:test';
import assert from 'node:assert/strict';
import type { AgentConversation, AgentHarnessStatus } from '@artag/contracts';
import { HarnessModule } from '../src/application/modules/agents/HarnessModule.js';
import {
  conv,
  createAnnotationsMock,
  createConfigMock,
  createHarness,
  createWindowControl,
  defaultSeed,
} from './helpers/harnessMocks.js';

test('HarnessModule fusiona anotaciones locales y nativas por harness', async () => {
  const ag = createHarness('antigravity', 'Antigravity', {
    conversations: [conv('ag1', 'antigravity', { title: 'Con nativo' })],
    withNativeAnnotations: true,
  });
  const oc = createHarness('opencode', 'OpenCode', {
    conversations: [conv('shared', 'opencode', { title: 'Local' })],
  });
  const wc = createWindowControl();
  const cfg = createConfigMock(defaultSeed());
  const ann = createAnnotationsMock();
  const mod = new HarnessModule(wc.port, [ag.adapter, oc.adapter], cfg.port, ann.port, {
    enableAutoPoll: false,
    sendThrottleMs: 0,
  });
  try {
    await mod.pollAll();

    // Antigravity: anotación nativa sin espejo local.
    let res = await mod.executeAction('toggle_pin', { harnessId: 'antigravity', id: 'ag1' });
    assert.equal(res.ok, true);
    assert.equal(ag.state.nativeAnnotations.at(-1)?.patch.pinned, true);
    assert.equal(ann.items.has('antigravity:ag1'), false);
    assert.equal(mod.getState().conversations.find((c) => c.id === 'ag1')?.pinned, true);

    // OpenCode: sin API nativa → anotación local.
    await mod.executeAction('select_harness', { harnessId: 'opencode' });
    res = await mod.executeAction('toggle_star', { harnessId: 'opencode', id: 'shared' });
    assert.equal(res.ok, true);
    assert.equal(ann.items.get('opencode:shared')?.starred, true);
    assert.equal(mod.getState().conversations.find((c) => c.id === 'shared')?.starred, true);

    // Archive y restaurar con valor explícito.
    res = await mod.executeAction('archive', { harnessId: 'opencode', id: 'shared' });
    assert.equal(res.ok, true);
    assert.equal(mod.getState().conversations.find((c) => c.id === 'shared')?.archived, true);
    res = await mod.executeAction('archive', {
      harnessId: 'opencode',
      id: 'shared',
      archived: false,
    });
    assert.equal(res.ok, true);
    assert.equal(mod.getState().conversations.find((c) => c.id === 'shared')?.archived, false);

    // Sin harnessId: resuelve el runtime por ID de conversación (también entre harnesses).
    await mod.executeAction('select_harness', { harnessId: 'antigravity' });
    res = await mod.executeAction('toggle_pin', { id: 'shared' });
    assert.equal(res.ok, true);
    assert.equal(ann.items.get('opencode:shared')?.pinned, true);

    // Tras re-sondear se conservan las anotaciones locales.
    await mod.pollAll();
    await mod.executeAction('select_harness', { harnessId: 'opencode' });
    await mod.pollAll();
    const shared = mod.getState().conversations.find((c) => c.id === 'shared');
    assert.equal(shared?.starred, true);
    assert.equal(shared?.pinned, true);
    assert.equal(shared?.archived, false);

    await mod.executeAction('select_harness', { harnessId: 'antigravity' });
    await mod.pollAll();
    assert.equal(mod.getState().conversations.find((c) => c.id === 'ag1')?.pinned, true);

    assert.equal((await mod.executeAction('toggle_star', { id: '' })).ok, false);
    assert.equal(
      (await mod.executeAction('toggle_star', { harnessId: 'opencode', id: 'nope' })).ok,
      false
    );
  } finally {
    mod.dispose();
  }
});

test('HarnessModule cubre foco, interrupción, modelos/agentes, creación de prompt y alertas', async () => {
  const ag = createHarness('antigravity', 'Antigravity', {
    conversations: [conv('ag1', 'antigravity', { title: 'Refactor' })],
    focusHints: { processes: ['Antigravity'], titles: ['Antigravity'] },
    withModels: false,
  });
  const oc = createHarness('opencode', 'OpenCode', {
    conversations: [conv('s1', 'opencode', { title: 'Fix build', runState: 'running' })],
    models: [{ id: 'openai::gpt-5', label: 'GPT-5', providerID: 'openai', modelId: 'gpt-5' }],
    agents: ['build', 'plan'],
    focusHints: { processes: ['OpenCode', 'opencode-desktop'], titles: ['OpenCode'] },
  });
  const cfg = createConfigMock(defaultSeed());
  const ann = createAnnotationsMock();
  const wc = createWindowControl();
  const mod = new HarnessModule(wc.port, [ag.adapter, oc.adapter], cfg.port, ann.port, {
    enableAutoPoll: false,
    sendThrottleMs: 0,
  });
  try {
    await mod.pollAll();
    await mod.executeAction('select_harness', { harnessId: 'opencode' });

    // Foco: intenta proceso primero y cae a título si falla.
    await mod.executeAction('focus', { harnessId: 'opencode' });
    assert.equal(wc.calls.at(-1), 'process:OpenCode|opencode-desktop');
    wc.result.process = false;
    await mod.executeAction('focus', { harnessId: 'opencode' });
    assert.equal(wc.calls.at(-1), 'title:OpenCode');
    wc.result.process = true;

    // onOpen enfoca el harness activo.
    const beforeOpen = wc.calls.length;
    const openRes = await mod.onOpen();
    assert.equal(openRes.ok, true);
    assert.equal(wc.calls.length, beforeOpen + 1);

    // Interrumpir la conversación seleccionada.
    let res = await mod.executeAction('interrupt', { harnessId: 'opencode' });
    assert.equal(res.ok, true);
    assert.deepEqual(oc.state.interruptCalls, ['s1']);
    assert.equal(
      mod.getState().conversations.find((c) => c.id === 's1')?.runState,
      'cancelling'
    );

    // set_model: aplica a la sesión seleccionada y guarda el valor por defecto.
    res = await mod.executeAction('set_model', {
      harnessId: 'opencode',
      model: 'openai::gpt-5',
    });
    assert.equal(res.ok, true);
    assert.equal(oc.state.modelCalls.length, 1);
    assert.deepEqual(oc.state.modelCalls[0], {
      model: 'openai::gpt-5',
      conversationId: 's1',
    });
    assert.equal(cfg.values.opencode.model, 'openai::gpt-5');
    assert.match(res.message || '', /Modelo aplicado en OpenCode/);

    // set_model en harness sin API de modelos: solo actualiza configuración.
    res = await mod.executeAction('set_model', { harnessId: 'antigravity', model: 'pro' });
    assert.equal(res.ok, true);
    assert.equal(cfg.values.antigravity.model, 'pro');
    assert.match(res.message || '', /Modelo predeterminado actualizado en Antigravity/);

    // set_agent.
    res = await mod.executeAction('set_agent', { harnessId: 'opencode', agent: 'plan' });
    assert.equal(res.ok, true);
    assert.deepEqual(oc.state.agentCalls, [{ agent: 'plan', conversationId: 's1' }]);
    assert.equal(cfg.values.opencode.agent, 'plan');
    assert.match(res.message || '', /Agente aplicado en OpenCode/);
    assert.equal((await mod.executeAction('set_agent', { harnessId: 'opencode', agent: '  ' })).ok, false);
    assert.equal(
      (await mod.executeAction('set_agent', { harnessId: 'antigravity', agent: 'x' })).ok,
      false
    );
    assert.equal((await mod.executeAction('set_model', { harnessId: 'opencode', model: '' })).ok, false);

    // create_prompt.
    res = await mod.executeAction('create_prompt', {
      harnessId: 'opencode',
      prompt: 'Corre los tests',
      title: 'Tests',
      model: 'openai::gpt-5',
      agent: 'build',
    });
    assert.equal(res.ok, true);
    assert.ok(oc.calls.includes('create:Corre los tests|Tests|openai::gpt-5|build'));
    const created = (res.data as { conversation: AgentConversation }).conversation;
    assert.equal(created.harnessId, 'opencode');
    assert.equal(created.title, 'Tests');
    assert.equal(mod.getState().activeHarnessId, 'opencode');
    assert.equal(mod.getState().selectedConversationId, created.id);
    assert.equal(mod.getState().conversations[0]?.id, created.id);
    assert.match(res.message || '', /Nueva conversación creada en OpenCode/);
    assert.equal(
      (await mod.executeAction('create_prompt', { harnessId: 'opencode', prompt: '  ' })).ok,
      false
    );

    // Transición running → idle del adaptador: alerta + descarte.
    oc.state.conversations = oc.state.conversations.map((c) =>
      c.id === 's1' ? { ...c, runState: 'idle' } : c
    );
    await mod.pollHarness('opencode');
    const note = mod.getState().notifications.find((n) => n.conversationId === 's1');
    assert.ok(note);
    assert.equal(note.detail, 'Conversación: Fix build');
    res = await mod.executeAction('dismiss_notification', { id: note.id });
    assert.equal(res.ok, true);
    assert.equal(mod.getState().notifications.some((n) => n.id === note.id), false);

    // reload_harness y refresh.
    const reloadBefore = oc.state.reloadCount;
    res = await mod.executeAction('reload_harness', { harnessId: 'opencode' });
    assert.equal(res.ok, true);
    assert.equal(oc.state.reloadCount, reloadBefore + 1);
    assert.match(res.message || '', /OpenCode reconectado/);

    res = await mod.executeAction('refresh', { harnessId: 'antigravity' });
    assert.equal(res.ok, true);
    assert.equal(res.message, 'Antigravity: 1 conversaciones (0 activas)');

    // Acción desconocida.
    assert.equal((await mod.executeAction('accion_inventada', {})).ok, false);
  } finally {
    mod.dispose();
  }
});

test('HarnessModule gestiona configuración por harness y campos dinámicos sin exponer secretos', async () => {
  const oc = createHarness('opencode', 'OpenCode', {
    conversations: [conv('s1', 'opencode', { runState: 'running' })],
    models: [{ id: 'openai::gpt-5', label: 'GPT-5 (openai)', providerID: 'openai', modelId: 'gpt-5' }],
    agents: ['build', 'plan'],
  });
  const cfg = createConfigMock(defaultSeed());
  cfg.secrets.opencode.password = 'pw-super-secreta';
  const ann = createAnnotationsMock();
  const wc = createWindowControl();
  const mod = new HarnessModule(wc.port, [oc.adapter], cfg.port, ann.port, {
    enableAutoPoll: false,
    sendThrottleMs: 0,
  });
  try {
    await mod.pollAll();

    const getRes = await mod.executeAction('get_harness_config', { harnessId: 'opencode' });
    assert.equal(getRes.ok, true);
    const harness = (getRes.data as { harness: AgentHarnessStatus }).harness;
    assert.equal(harness.id, 'opencode');
    const modelField = harness.fields.find((f) => f.key === 'model');
    assert.deepEqual(modelField?.options, [
      { value: 'openai::gpt-5', label: 'GPT-5 (openai)' },
    ]);
    const agentField = harness.fields.find((f) => f.key === 'agent');
    assert.deepEqual(agentField?.options, [
      { value: 'build', label: 'build' },
      { value: 'plan', label: 'plan' },
    ]);
    const passField = harness.fields.find((f) => f.key === 'password');
    assert.equal(passField?.hasValue, true);
    assert.equal(harness.secretsSet.password, true);
    assert.equal('password' in harness.config, false);
    assert.equal(JSON.stringify(getRes.data).includes('pw-super-secreta'), false);

    // Guardar URL fuerza recarga del adaptador.
    let upd = await mod.executeAction('update_harness_config', {
      harnessId: 'opencode',
      patch: { url: 'http://127.0.0.1:28894' },
    });
    assert.equal(upd.ok, true);
    assert.match(upd.message || '', /guardada/);
    assert.equal(oc.state.reloadCount, 1);
    assert.equal(cfg.values.opencode.url, 'http://127.0.0.1:28894');

    // Cambiar modelo/agente no exige reconectar.
    upd = await mod.executeAction('update_harness_config', {
      harnessId: 'opencode',
      patch: { model: 'openai::gpt-5', agent: 'plan' },
    });
    assert.equal(upd.ok, true);
    assert.equal(oc.state.reloadCount, 1);
    assert.equal(cfg.values.opencode.model, 'openai::gpt-5');
    assert.equal(cfg.values.opencode.agent, 'plan');

    // Patch inválido y sin cambios.
    const invalid = await mod.executeAction('update_harness_config', {
      harnessId: 'opencode',
      patch: 'x' as unknown as Record<string, unknown>,
    });
    assert.equal(invalid.ok, false);
    upd = await mod.executeAction('update_harness_config', {
      harnessId: 'opencode',
      patch: { model: 'openai::gpt-5' },
    });
    assert.equal(upd.ok, true);
    assert.match(upd.message || '', /Sin cambios/);
    const bad = await mod.executeAction('update_harness_config', {
      harnessId: 'opencode',
      patch: { port: 999999 },
    });
    assert.equal(bad.ok, false);
    assert.match(bad.error || '', /Puerto/);
    const unknown = await mod.executeAction('update_harness_config', {
      harnessId: 'nope',
      patch: { enabled: true },
    });
    assert.equal(unknown.ok, false);

    // Desactivar: limpia estado visible y deja de sondear.
    upd = await mod.executeAction('update_harness_config', {
      harnessId: 'opencode',
      patch: { enabled: false },
    });
    assert.equal(upd.ok, true);
    let status = mod.getState().harnesses.find((h) => h.id === 'opencode');
    assert.equal(status?.enabled, false);
    assert.equal(status?.available, false);
    assert.match(status?.detail || '', /Desactivado/);
    assert.equal(mod.getState().conversations.length, 0);
    const callsBefore = oc.state.statusCalls;
    await mod.pollAll();
    assert.equal(oc.state.statusCalls, callsBefore);
    const send = await mod.executeAction('send_to_active_window', {
      harnessId: 'opencode',
      prompt: 'hola',
    });
    assert.equal(send.ok, false);
    assert.match(send.error || '', /desactivado/i);

    // Reactivar: vuelve a sondear y lista conversaciones.
    upd = await mod.executeAction('update_harness_config', {
      harnessId: 'opencode',
      patch: { enabled: true },
    });
    assert.equal(upd.ok, true);
    status = mod.getState().harnesses.find((h) => h.id === 'opencode');
    assert.equal(status?.available, true);
    assert.equal(status?.conversationCount, 1);
  } finally {
    mod.dispose();
  }
});
