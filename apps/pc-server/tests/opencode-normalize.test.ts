import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeOpenCodeMessage,
  normalizeOpenCodeOutcome,
  parseOpenCodeSseBlock,
  translateOpenCodeEvent,
} from '../src/infrastructure/adapters/out/opencode/LocalOpenCodeAdapter.js';

test('normalizeOpenCodeMessage soporta formato legacy info/parts', () => {
  const msg = normalizeOpenCodeMessage({
    info: { id: 'm1', role: 'assistant', time: { created: 1700000000000 } },
    parts: [
      { type: 'text', text: 'Hola' },
      { type: 'tool', name: 'bash' },
      { type: 'text', text: 'mundo' },
    ],
  });
  assert.ok(msg);
  assert.equal(msg.id, 'm1');
  assert.equal(msg.role, 'assistant');
  assert.equal(msg.text, 'Hola\nmundo');
  assert.equal(msg.createdAt, new Date(1700000000000).toISOString());

  const user = normalizeOpenCodeMessage({
    info: { id: 'm2', role: 'user', time: { created: '2026-12-20T10:00:00.000Z' } },
    parts: [{ type: 'text', text: 'Pregunta' }],
  });
  assert.equal(user?.role, 'user');
  assert.equal(user?.text, 'Pregunta');

  // Roles desconocidos o sin texto visible se omiten.
  assert.equal(
    normalizeOpenCodeMessage({ info: { role: 'system' }, parts: [{ type: 'text', text: 'x' }] }),
    null
  );
  assert.equal(
    normalizeOpenCodeMessage({ info: { role: 'assistant' }, parts: [{ type: 'tool' }] }),
    null
  );
});

test('normalizeOpenCodeMessage soporta mensajes v2 con content[] y error', () => {
  const user = normalizeOpenCodeMessage({
    id: 'u1',
    type: 'user',
    content: [
      { type: 'text', text: 'Hola' },
      { type: 'text', text: 'mundo' },
    ],
    time: { created: 1700000000000 },
  });
  assert.deepEqual(user, {
    id: 'u1',
    role: 'user',
    text: 'Hola\nmundo',
    createdAt: new Date(1700000000000).toISOString(),
  });

  const assistant = normalizeOpenCodeMessage({
    id: 'a1',
    type: 'assistant',
    content: [{ type: 'text', text: 'Listo' }],
    time: { created: 1700000001000 },
  });
  assert.equal(assistant?.role, 'assistant');
  assert.equal(assistant?.text, 'Listo');

  const withError = normalizeOpenCodeMessage({
    id: 'a2',
    type: 'assistant',
    error: { message: 'Se agotó el tiempo' },
  });
  assert.equal(withError?.text, '⚠️ Se agotó el tiempo');

  const fromText = normalizeOpenCodeMessage({ id: 'u2', type: 'user', text: '  directo  ' });
  assert.equal(fromText?.text, 'directo');

  // Truncado de textos largos.
  const longUser = normalizeOpenCodeMessage({ id: 'u3', type: 'user', text: 'x'.repeat(3000) });
  assert.equal(longUser?.text.length, 2000);
  const longAssistant = normalizeOpenCodeMessage({
    id: 'a3',
    type: 'assistant',
    text: 'y'.repeat(5000),
  });
  assert.equal(longAssistant?.text.length, 3500);

  // Tipos no conversacionales, vacíos o entradas inválidas.
  assert.equal(normalizeOpenCodeMessage({ id: 't1', type: 'tool', text: 'x' }), null);
  assert.equal(normalizeOpenCodeMessage({ id: 'e1', type: 'user', text: '   ' }), null);
  assert.equal(normalizeOpenCodeMessage(null as never), null);
});

test('parseOpenCodeSseBlock extrae data JSON válido', () => {
  const parsed = parseOpenCodeSseBlock('event: message\ndata: {"id":1,\ndata: "type":"session.idle"}');
  assert.deepEqual(parsed, { id: 1, type: 'session.idle' });
  assert.equal(parseOpenCodeSseBlock('event: ping'), null);
  assert.equal(parseOpenCodeSseBlock('data: no-json'), null);
  assert.equal(parseOpenCodeSseBlock('data: 42'), null);
});

test('translateOpenCodeEvent neutraliza eventos de sesión, permisos y formularios', () => {
  assert.deepEqual(
    translateOpenCodeEvent({
      type: 'session.execution.succeeded',
      data: { sessionID: 's1' },
    }),
    { type: 'session.execution.succeeded', sessionId: 's1', outcome: 'succeeded', affectsPending: false, formSessionId: undefined }
  );
  assert.deepEqual(
    translateOpenCodeEvent({
      type: 'session.execution.failed',
      data: { sessionId: 's2' },
    }),
    { type: 'session.execution.failed', sessionId: 's2', outcome: 'failed', affectsPending: false, formSessionId: undefined }
  );
  assert.deepEqual(
    translateOpenCodeEvent({
      type: 'session.execution.interrupted',
      properties: { sessionID: 's3' },
    }),
    { type: 'session.execution.interrupted', sessionId: 's3', outcome: 'interrupted', affectsPending: false, formSessionId: undefined }
  );

  const perm = translateOpenCodeEvent({
    type: 'permission.asked',
    properties: { sessionId: 's1' },
  });
  assert.ok(perm);
  assert.equal(perm.type, 'permission.asked');
  assert.equal(perm.sessionId, 's1');
  assert.equal(perm.affectsPending, true);
  assert.equal(perm.outcome, undefined);

  const question = translateOpenCodeEvent({
    type: 'question.updated',
    data: { sessionID: 's4' },
  });
  assert.equal(question?.affectsPending, true);
  assert.equal(question?.sessionId, 's4');

  const form = translateOpenCodeEvent({
    type: 'form.created',
    data: { form: { sessionID: 's5' } },
  });
  assert.equal(form?.affectsPending, true);
  assert.equal(form?.formSessionId, 's5');
  assert.equal(form?.sessionId, 's5');

  // Eventos no relevantes o inválidos se ignoran.
  assert.equal(
    translateOpenCodeEvent({ type: 'message.part.updated', data: { sessionID: 's1' } }),
    null
  );
  assert.equal(translateOpenCodeEvent({ type: 'session.idle' }), null);
  assert.equal(translateOpenCodeEvent({ data: {} }), null);
  assert.equal(translateOpenCodeEvent(null as never), null);
});

test('normalizeOpenCodeOutcome solo acepta desenlaces conocidos', () => {
  assert.equal(normalizeOpenCodeOutcome('succeeded'), 'succeeded');
  assert.equal(normalizeOpenCodeOutcome('failed'), 'failed');
  assert.equal(normalizeOpenCodeOutcome('interrupted'), 'interrupted');
  assert.equal(normalizeOpenCodeOutcome('running'), undefined);
  assert.equal(normalizeOpenCodeOutcome(undefined), undefined);
  assert.equal(normalizeOpenCodeOutcome(42), undefined);
});
