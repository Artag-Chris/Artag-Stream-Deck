import test from 'node:test';
import assert from 'node:assert/strict';
import { makeOpenCode } from './helpers/opencodeMocks.js';

test('LocalOpenCodeAdapter (Rune) lista permisos/formularios y responde', async () => {
  const { adapter, fetchMock } = makeOpenCode();
  try {
    const convs = await adapter.listConversations(30);
    const pending = await adapter.listPendingRequests(convs);
    assert.deepEqual(
      pending.map((p) => p.id),
      ['oc_perm_p1', 'oc_form_f1']
    );

    const perm = pending[0]!;
    assert.equal(perm.kind, 'permission');
    assert.equal(perm.harnessId, 'opencode');
    assert.equal(perm.conversationId, 's1');
    assert.equal(perm.conversationTitle, 'Refactor');
    assert.equal(perm.title, '¿Ejecutar tests?');
    assert.match(perm.detail || '', /npm test/);
    assert.match(perm.detail || '', /src\/\*\*/);
    assert.deepEqual(
      perm.options.map((o) => [o.id, o.value, o.kind]),
      [
        ['oc_allow_once', 'once', 'approve'],
        ['oc_allow_always', 'always', 'always'],
        ['oc_reject', 'reject', 'reject'],
      ]
    );

    const form = pending[1]!;
    assert.equal(form.kind, 'question');
    assert.equal(form.title, 'Config');
    assert.match(form.detail || '', /¿Confirmar\?/);
    assert.match(form.detail || '', /Entorno/);
    assert.deepEqual(
      form.options.map((o) => [o.label, o.value, o.fieldKey, o.kind]),
      [
        ['¿Confirmar?: Sí', 'true', 'confirm', 'choice'],
        ['¿Confirmar?: No', 'false', 'confirm', 'reject'],
        ['Entorno: Dev', 'dev', 'env', 'choice'],
        ['Entorno: Prod', 'prod', 'env', 'choice'],
      ]
    );

    // Permisos en Rune usan { decision }.
    await adapter.respondRequest(perm, { kind: 'reject' });
    assert.deepEqual(
      fetchMock.calls.filter((c) => c.path === '/api/session/s1/permission/p1/reply').at(-1)
        ?.body,
      { decision: 'reject' }
    );
    await adapter.respondRequest(perm, { kind: 'always' });
    assert.deepEqual(
      fetchMock.calls.filter((c) => c.path === '/api/session/s1/permission/p1/reply').at(-1)
        ?.body,
      { decision: 'always' }
    );
    await adapter.respondRequest(perm, { kind: 'approve', value: 'once' });
    assert.deepEqual(
      fetchMock.calls.filter((c) => c.path === '/api/session/s1/permission/p1/reply').at(-1)
        ?.body,
      { decision: 'once' }
    );

    // Formulario: lee el form para convertir boolean/número/select.
    await adapter.respondRequest(form, { kind: 'choice', fieldKey: 'confirm', value: 'true' });
    assert.deepEqual(
      fetchMock.calls.filter((c) => c.path === '/api/session/s1/form/f1/reply').at(-1)?.body,
      { answer: { confirm: true } }
    );
    await adapter.respondRequest(form, { kind: 'choice', fieldKey: 'env', value: 'prod' });
    assert.deepEqual(
      fetchMock.calls.filter((c) => c.path === '/api/session/s1/form/f1/reply').at(-1)?.body,
      { answer: { env: 'prod' } }
    );

    await assert.rejects(
      () => adapter.respondRequest({ ...perm, id: 'raro_1' }, { kind: 'approve' }),
      /Solicitud de OpenCode no reconocida/
    );
  } finally {
    adapter.dispose();
  }
});

test('LocalOpenCodeAdapter (CLI) mapea preguntas y respuestas', async () => {
  const { adapter, fetchMock } = makeOpenCode({ adapter: { forceDialect: 'cli' } });
  try {
    const convs = await adapter.listConversations(30);
    const pending = await adapter.listPendingRequests(convs);
    assert.deepEqual(
      pending.map((p) => p.id),
      ['oc_perm_p1', 'oc_q_q1']
    );

    const q = pending[1]!;
    assert.equal(q.kind, 'question');
    assert.equal(q.title, 'Color');
    assert.equal(q.detail, '¿Cuál?');
    assert.deepEqual(
      q.options.map((o) => [o.id, o.label, o.value, o.fieldKey]),
      [
        ['oc_q_0_0', 'Rojo', 'Rojo', 'q:0'],
        ['oc_q_0_1', 'Azul', 'blue', 'q:0'],
      ]
    );

    await adapter.respondRequest(q, { kind: 'choice', fieldKey: 'q:0', value: 'blue' });
    assert.deepEqual(
      fetchMock.calls.filter((c) => c.path === '/api/session/s1/question/q1/reply').at(-1)
        ?.body,
      { answers: [['blue']] }
    );

    // Permisos en CLI usan { reply }.
    await adapter.respondRequest(pending[0]!, { kind: 'approve' });
    assert.deepEqual(
      fetchMock.calls.filter((c) => c.path === '/api/session/s1/permission/p1/reply').at(-1)
        ?.body,
      { reply: 'once' }
    );
    await adapter.respondRequest(pending[0]!, { kind: 'deny' });
    assert.deepEqual(
      fetchMock.calls.filter((c) => c.path === '/api/session/s1/permission/p1/reply').at(-1)
        ?.body,
      { reply: 'reject' }
    );

    // No consulta endpoints exclusivos de Rune.
    assert.equal(
      fetchMock.calls.filter((c) => c.path.includes('/form')).length,
      0
    );
  } finally {
    adapter.dispose();
  }
});
