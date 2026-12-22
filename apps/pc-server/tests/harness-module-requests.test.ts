import test from 'node:test';
import assert from 'node:assert/strict';
import { HarnessModule } from '../src/application/modules/agents/HarnessModule.js';
import {
  conv,
  createAnnotationsMock,
  createConfigMock,
  createHarness,
  createWindowControl,
  defaultSeed,
  request,
} from './helpers/harnessMocks.js';

function buildPending() {
  const perm = request('oc_perm_p1', {
    harnessId: 'opencode',
    harnessName: 'OpenCode',
    conversationId: 's1',
    conversationTitle: 'Sesión',
    kind: 'permission',
    title: '¿Ejecutar?',
    options: [
      { id: 'allow_once', label: 'Permitir', kind: 'approve', value: 'once' },
      { id: 'allow_always', label: 'Siempre', kind: 'always', value: 'always' },
      { id: 'reject', label: 'Rechazar', kind: 'reject', value: 'reject' },
    ],
  });
  const question = request('oc_q_q1', {
    harnessId: 'opencode',
    harnessName: 'OpenCode',
    conversationId: 's1',
    conversationTitle: 'Sesión',
    kind: 'question',
    title: '¿Cuál?',
    options: [
      { id: 'opt_a', label: 'A', kind: 'choice', value: 'a', fieldKey: 'q:0' },
      { id: 'opt_b', label: 'B', kind: 'choice', value: 'b', fieldKey: 'q:0' },
    ],
  });
  return { perm, question };
}

function makeRequestsModule() {
  const { perm, question } = buildPending();
  const oc = createHarness('opencode', 'OpenCode', {
    conversations: [conv('s1', 'opencode', { title: 'Sesión', runState: 'running' })],
    pending: [perm, question],
    withRequests: true,
  });
  const wc = createWindowControl();
  const cfg = createConfigMock(defaultSeed());
  const ann = createAnnotationsMock();
  const mod = new HarnessModule(wc.port, [oc.adapter], cfg.port, ann.port, {
    enableAutoPoll: false,
    sendThrottleMs: 0,
  });
  return { mod, oc, perm, question };
}

test('HarnessModule lista, responde y descarta solicitudes pendientes', async () => {
  const { mod, oc } = makeRequestsModule();
  try {
    await mod.pollAll();
    let pend = mod.getState().pendingRequests;
    assert.equal(pend.length, 2);
    assert.equal(pend[0]?.harnessId, 'opencode');
    assert.equal(pend[0]?.harnessName, 'OpenCode');
    assert.equal(pend[0]?.conversationTitle, 'Sesión');

    // Responder por optionId resuelve kind/value de la opción.
    let res = await mod.executeAction('respond_pending_request', {
      harnessId: 'opencode',
      requestId: 'oc_perm_p1',
      optionId: 'allow_always',
    });
    assert.equal(res.ok, true);
    assert.match(res.message || '', /Permiso concedido siempre/);
    const last = oc.responses.at(-1);
    assert.ok(last);
    assert.equal(last.id, 'oc_perm_p1');
    assert.equal(last.answer.kind, 'always');
    assert.equal(last.answer.value, 'always');
    assert.equal(last.answer.optionId, 'allow_always');

    // Repetir no vuelve a llamar al adaptador.
    const dup = await mod.executeAction('respond_pending_request', {
      harnessId: 'opencode',
      requestId: 'oc_perm_p1',
      optionId: 'allow_once',
    });
    assert.equal(dup.ok, true);
    assert.match(dup.message || '', /ya fue respondido/i);
    assert.equal(oc.responses.length, 1);

    // La solicitud desaparece del estado y no reaparece al sondear.
    assert.deepEqual(
      mod.getState().pendingRequests.map((p) => p.id),
      ['oc_q_q1']
    );
    await mod.pollHarness('opencode');
    assert.deepEqual(
      mod.getState().pendingRequests.map((p) => p.id),
      ['oc_q_q1']
    );

    // Responder pregunta por optionId sin kind (alias respond_pending_prompt).
    res = await mod.executeAction('respond_pending_prompt', {
      requestId: 'oc_q_q1',
      optionId: 'opt_b',
    });
    assert.equal(res.ok, true);
    assert.match(res.message || '', /Opción enviada/);
    const lastQ = oc.responses.at(-1);
    assert.ok(lastQ);
    assert.equal(lastQ.answer.kind, 'choice');
    assert.equal(lastQ.answer.value, 'b');
    assert.equal(lastQ.answer.optionId, 'opt_b');
    assert.equal(lastQ.answer.fieldKey, 'q:0');

    // Descartar impide que reaparezca aunque el adaptador lo siga devolviendo.
    const { perm, question } = buildPending();
    oc.state.pending = [perm, question];
    const disc = await mod.executeAction('dismiss_pending_request', {
      harnessId: 'opencode',
      requestId: 'oc_q_q1',
    });
    assert.equal(disc.ok, true);
    await mod.pollHarness('opencode');
    assert.equal(mod.getState().pendingRequests.length, 0);
    const discDup = await mod.executeAction('dismiss_pending_prompt', {
      harnessId: 'opencode',
      requestId: 'oc_q_q1',
    });
    assert.equal(discDup.ok, true);

    assert.equal((await mod.executeAction('respond_pending_request', { requestId: 'nope' })).ok, false);
    assert.equal((await mod.executeAction('dismiss_pending_request', { requestId: 'nope' })).ok, false);
    assert.equal((await mod.executeAction('respond_pending_request', {})).ok, false);
    assert.equal((await mod.executeAction('dismiss_pending_request', {})).ok, false);
  } finally {
    mod.dispose();
  }
});

test('HarnessModule mantiene la solicitud si el adaptador falla al responder', async () => {
  const { mod, oc } = makeRequestsModule();
  try {
    await mod.pollAll();
    oc.state.failRespond = true;
    let res = await mod.executeAction('respond_pending_request', {
      harnessId: 'opencode',
      requestId: 'oc_perm_p1',
      kind: 'approve',
    });
    assert.equal(res.ok, false);
    assert.match(res.error || '', /respond boom/);
    assert.deepEqual(
      mod.getState().pendingRequests.map((p) => p.id),
      ['oc_perm_p1', 'oc_q_q1']
    );

    oc.state.failRespond = false;
    res = await mod.executeAction('respond_pending_request', {
      harnessId: 'opencode',
      requestId: 'oc_perm_p1',
      kind: 'approve',
    });
    assert.equal(res.ok, true);
    assert.match(res.message || '', /Comando aprobado/);
    assert.equal(oc.responses.at(-1)?.answer.kind, 'approve');

    // Pregunta sin opción: kind por defecto choice.
    res = await mod.executeAction('respond_pending_request', {
      harnessId: 'opencode',
      requestId: 'oc_q_q1',
      value: 'texto libre',
      fieldKey: 'q:0',
    });
    assert.equal(res.ok, true);
    assert.match(res.message || '', /Opción enviada/);
    const lastQ = oc.responses.at(-1);
    assert.equal(lastQ?.answer.kind, 'choice');
    assert.equal(lastQ?.answer.value, 'texto libre');
    assert.equal(lastQ?.answer.fieldKey, 'q:0');
  } finally {
    mod.dispose();
  }
});
