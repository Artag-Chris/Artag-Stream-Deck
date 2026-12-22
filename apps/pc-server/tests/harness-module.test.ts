import test from 'node:test';
import assert from 'node:assert/strict';
import type { AgentsState } from '@artag/contracts';
import { HarnessModule } from '../src/application/modules/agents/HarnessModule.js';
import { DeckOrchestratorService } from '../src/application/services/DeckOrchestratorService.js';
import type { TelemetryPort } from '../src/domain/ports/out/TelemetryPort.js';
import type { BrowserBridgePort } from '../src/domain/ports/out/BrowserBridgePort.js';
import {
  conv,
  createAnnotationsMock,
  createConfigMock,
  createHarness,
  createWindowControl,
  defaultSeed,
  msg,
} from './helpers/harnessMocks.js';

function makeModule(
  harnesses: ReturnType<typeof createHarness>[],
  opts: { enableAutoPoll?: boolean } = {}
) {
  const wc = createWindowControl();
  const cfg = createConfigMock(defaultSeed());
  const ann = createAnnotationsMock();
  const mod = new HarnessModule(wc.port, harnesses.map((h) => h.adapter), cfg.port, ann.port, {
    enableAutoPoll: opts.enableAutoPoll === true,
    sendThrottleMs: 0,
  });
  return { mod, wc, cfg, ann };
}

test('HarnessModule encola alertas de ambos harness sin perder ninguna', async () => {
  const ag = createHarness('antigravity', 'Antigravity', {
    conversations: [conv('ag1', 'antigravity', { title: 'Refactor Auth', runState: 'running' })],
    messages: { ag1: [msg('u1', 'user', 'hola')] },
  });
  const oc = createHarness('opencode', 'OpenCode', {
    conversations: [conv('oc1', 'opencode', { title: 'Fix build', runState: 'running' })],
  });
  const { mod } = makeModule([ag, oc]);
  try {
    await mod.pollAll();
    assert.equal(mod.getState().notifications.length, 0);
    assert.equal(mod.getState().activeHarnessId, 'antigravity');
    assert.equal(mod.getState().harnesses.find((h) => h.id === 'antigravity')?.runningCount, 1);
    assert.equal(mod.getState().conversations[0]?.id, 'ag1');
    assert.equal(mod.getState().selectedMessages.length, 1);

    ag.state.conversations = ag.state.conversations.map((c) => ({ ...c, runState: 'idle' }));
    oc.state.conversations = oc.state.conversations.map((c) => ({
      ...c,
      runState: 'idle',
      outcome: 'failed',
    }));
    await mod.pollAll();

    const notes = mod.getState().notifications;
    assert.equal(notes.length, 2);
    const nAg = notes.find((n) => n.harnessId === 'antigravity');
    const nOc = notes.find((n) => n.harnessId === 'opencode');
    assert.ok(nAg);
    assert.ok(nOc);
    assert.equal(nAg.title, 'Antigravity terminó la tarea');
    assert.equal(nAg.detail, 'Conversación: Refactor Auth');
    assert.equal(nAg.harnessName, 'Antigravity');
    assert.equal(nAg.conversationId, 'ag1');
    assert.equal(nOc.title, 'OpenCode terminó la tarea');
    assert.equal(nOc.detail, 'Conversación: Fix build');
    assert.equal(nOc.harnessName, 'OpenCode');
    assert.equal(nOc.outcome, 'failed');

    // No se duplican en el siguiente ciclo.
    await mod.pollAll();
    assert.equal(mod.getState().notifications.length, 2);
  } finally {
    mod.dispose();
  }
});

test('HarnessModule aplica el outcome del evento SSE en la siguiente reconciliación', async () => {
  const oc = createHarness('opencode', 'OpenCode', {
    withEvents: true,
    conversations: [conv('s1', 'opencode', { title: 'SSE Task', runState: 'running' })],
  });
  const { mod } = makeModule([oc], { enableAutoPoll: true });
  try {
    await mod.pollHarness('opencode');
    assert.ok(oc.state.emitEvent);
    oc.state.conversations = oc.state.conversations.map((c) => ({ ...c, runState: 'idle' }));
    oc.state.emitEvent({
      type: 'session.execution.succeeded',
      sessionId: 's1',
      outcome: 'succeeded',
    });
    await mod.pollHarness('opencode');
    const note = mod.getState().notifications[0];
    assert.ok(note);
    assert.equal(note.outcome, 'succeeded');
    assert.equal(note.title, 'OpenCode terminó la tarea');
  } finally {
    mod.dispose();
  }
});

test('HarnessModule encola envíos FIFO y deduplica por clientMsgId', async () => {
  const oc = createHarness('opencode', 'OpenCode', {
    sendDelayMs: 15,
    conversations: [conv('s1', 'opencode', { runState: 'running' })],
  });
  const { mod } = makeModule([oc]);
  try {
    await mod.pollHarness('opencode');
    const [r1, r2, r3] = await Promise.all([
      mod.executeAction('send_to_active_window', {
        harnessId: 'opencode',
        conversationId: 's1',
        prompt: 'primero',
        clientMsgId: 'c1',
      }),
      mod.executeAction('send_to_active_window', {
        harnessId: 'opencode',
        conversationId: 's1',
        prompt: 'segundo',
        clientMsgId: 'c2',
      }),
      mod.executeAction('send_to_active_window', {
        harnessId: 'opencode',
        conversationId: 's1',
        prompt: 'tercero',
        clientMsgId: 'c3',
      }),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r3.ok, true);
    assert.deepEqual(oc.sent.map((s) => s.prompt), ['primero', 'segundo', 'tercero']);
    assert.equal(oc.sent[0]?.conversationId, 's1');
    assert.equal(oc.sent[0]?.clientMsgId, 'c1');

    // Mismo clientMsgId en la misma sesión → deduplicado sin reenviar.
    const dup = await mod.executeAction('send_to_active_window', {
      harnessId: 'opencode',
      conversationId: 's1',
      prompt: 'primero',
      clientMsgId: 'c1',
    });
    assert.equal(dup.ok, true);
    assert.match(dup.message || '', /deduplicado/i);
    assert.equal(oc.sent.length, 3);

    // Un fallo no bloquea los envíos siguientes y el id fallido puede reintentarse.
    oc.state.failSendFor.add('boom');
    const [failRes, afterRes] = await Promise.all([
      mod.executeAction('send_to_active_window', {
        harnessId: 'opencode',
        conversationId: 's1',
        prompt: 'boom',
        clientMsgId: 'c4',
      }),
      mod.executeAction('send_to_active_window', {
        harnessId: 'opencode',
        conversationId: 's1',
        prompt: 'después',
        clientMsgId: 'c5',
      }),
    ]);
    assert.equal(failRes.ok, false);
    assert.match(failRes.error || '', /fallo:boom/);
    assert.equal(afterRes.ok, true);
    assert.deepEqual(
      oc.sent.map((s) => s.prompt),
      ['primero', 'segundo', 'tercero', 'después']
    );
    oc.state.failSendFor.delete('boom');
    const retry = await mod.executeAction('send_to_active_window', {
      harnessId: 'opencode',
      conversationId: 's1',
      prompt: 'boom',
      clientMsgId: 'c4',
    });
    assert.equal(retry.ok, true);
    assert.equal(oc.sent.length, 5);

    const empty = await mod.executeAction('send_to_active_window', {
      harnessId: 'opencode',
      prompt: '   ',
    });
    assert.equal(empty.ok, false);
  } finally {
    mod.dispose();
  }
});

test('HarnessModule cambia de harness activo y resuelve conversaciones entre harnesses', async () => {
  const ag = createHarness('antigravity', 'Antigravity', {
    conversations: [conv('ag1', 'antigravity', { title: 'AG' })],
    messages: { ag1: [msg('m1', 'user', 'ag hola')] },
  });
  const oc = createHarness('opencode', 'OpenCode', {
    conversations: [
      conv('oc1', 'opencode', { title: 'OC', runState: 'running' }),
      conv('oc2', 'opencode', { title: 'OC2', archived: true }),
    ],
    messages: { oc1: [msg('o1', 'assistant', 'oc hola')], oc2: [] },
  });
  const { mod } = makeModule([ag, oc]);
  try {
    await mod.pollAll();
    let st = mod.getState();
    assert.equal(st.activeHarnessId, 'antigravity');
    assert.deepEqual(st.conversations.map((c) => c.id), ['ag1']);

    let res = await mod.executeAction('select_harness', { harnessId: 'opencode' });
    assert.equal(res.ok, true);
    st = mod.getState();
    assert.equal(st.activeHarnessId, 'opencode');
    assert.deepEqual(st.conversations.map((c) => c.id), ['oc1', 'oc2']);
    // Selección automática: primera conversación no archivada.
    assert.equal(st.selectedConversationId, 'oc1');
    assert.deepEqual(st.selectedMessages.map((m) => m.id), ['o1']);

    // Elegir una conversación de otro harness sin indicarlo cambia el harness activo.
    res = await mod.executeAction('select_conversation', { id: 'ag1' });
    assert.equal(res.ok, true);
    st = mod.getState();
    assert.equal(st.activeHarnessId, 'antigravity');
    assert.equal(st.selectedConversationId, 'ag1');
    assert.deepEqual(st.selectedMessages.map((m) => m.id), ['m1']);

    res = await mod.executeAction('select_harness', {
      harnessId: 'opencode',
      conversationId: 'oc1',
    });
    assert.equal(res.ok, true);
    st = mod.getState();
    assert.equal(st.activeHarnessId, 'opencode');
    assert.equal(st.selectedConversationId, 'oc1');

    assert.equal((await mod.executeAction('select_harness', { harnessId: 'nope' })).ok, false);
    assert.equal((await mod.executeAction('select_conversation', { id: 'missing' })).ok, false);
    assert.equal((await mod.executeAction('select_conversation', { id: '' })).ok, false);

    // Si falla la lectura de mensajes no se cambia la selección.
    ag.state.messages.ag1 = [];
    let throwMessages = true;
    const originalGet = ag.adapter.getMessages.bind(ag.adapter);
    ag.adapter.getMessages = async (id, limit) => {
      if (throwMessages) throw new Error('no se pudo leer');
      return originalGet(id, limit);
    };
    res = await mod.executeAction('select_conversation', { id: 'ag1' });
    assert.equal(res.ok, false);
    assert.match(res.error || '', /no se pudo leer/);
    assert.equal(mod.getState().activeHarnessId, 'opencode');
    throwMessages = false;
  } finally {
    mod.dispose();
  }
});

test('HarnessModule aísla errores de un harness y respeta desactivados', async () => {
  const ag = createHarness('antigravity', 'Antigravity', {
    conversations: [conv('ag1', 'antigravity')],
  });
  const oc = createHarness('opencode', 'OpenCode', {
    conversations: [conv('s1', 'opencode')],
  });
  const { mod, cfg } = makeModule([ag, oc]);
  try {
    ag.state.failStatus = true;
    oc.state.failList = true;
    await mod.pollAll();
    let st = mod.getState();
    let agStatus = st.harnesses.find((h) => h.id === 'antigravity');
    let ocStatus = st.harnesses.find((h) => h.id === 'opencode');
    assert.equal(agStatus?.available, false);
    assert.equal(agStatus?.mode, 'offline');
    assert.match(agStatus?.detail || '', /status boom/);
    assert.equal(ocStatus?.available, false);
    assert.match(ocStatus?.detail || '', /list boom/);

    ag.state.failStatus = false;
    oc.state.failList = false;
    await mod.pollAll();
    st = mod.getState();
    agStatus = st.harnesses.find((h) => h.id === 'antigravity');
    ocStatus = st.harnesses.find((h) => h.id === 'opencode');
    assert.equal(agStatus?.available, true);
    assert.equal(ocStatus?.available, true);
    assert.equal(ocStatus?.conversationCount, 1);

    // Desactivado en configuración: no se sondea el adaptador.
    cfg.values.antigravity.enabled = false;
    const callsBefore = ag.state.statusCalls;
    await mod.pollHarness('antigravity');
    agStatus = mod.getState().harnesses.find((h) => h.id === 'antigravity');
    assert.equal(agStatus?.enabled, false);
    assert.equal(agStatus?.available, false);
    assert.match(agStatus?.detail || '', /Desactivado/);
    assert.equal(ag.state.statusCalls, callsBefore);
  } finally {
    mod.dispose();
  }
});

test('DeckOrchestratorService resuelve el alias antigravity → agents', async () => {
  const oc = createHarness('opencode', 'OpenCode', {
    conversations: [conv('s1', 'opencode', { title: 'Hola' })],
  });
  const { mod, wc } = makeModule([oc]);
  try {
    const telemetry = { getSnapshot: () => ({}) } as unknown as TelemetryPort;
    const bridge = { isConnected: () => false } as unknown as BrowserBridgePort;
    const orchestrator = new DeckOrchestratorService([mod], telemetry, bridge);

    const opened = await orchestrator.openModule('antigravity');
    assert.equal(opened.result.ok, true);
    assert.ok(wc.calls.some((c) => c.startsWith('process:OpenCode')));

    const changes: string[] = [];
    const off = orchestrator.onModuleStateChange((id) => changes.push(id));
    const acted = await orchestrator.executeAction('antigravity', 'select_harness', {
      harnessId: 'opencode',
    });
    assert.equal(acted.ok, true);
    off();
    assert.ok(changes.length > 0 && changes.every((id) => id === 'agents'));

    const all = orchestrator.getAllStates() as Record<string, AgentsState>;
    assert.equal(all.agents, all.antigravity);
    assert.equal(all.antigravity?.activeHarnessId, 'opencode');
    assert.deepEqual(
      orchestrator.listModules().map((m) => m.id),
      ['agents']
    );

    const missing = await orchestrator.openModule('desconocido');
    assert.equal(missing.result.ok, false);
    assert.equal((await orchestrator.executeAction('desconocido', 'focus')).ok, false);
  } finally {
    mod.dispose();
  }
});
