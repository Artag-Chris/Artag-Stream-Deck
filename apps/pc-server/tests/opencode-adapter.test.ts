import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { LocalOpenCodeAdapter } from '../src/infrastructure/adapters/out/opencode/LocalOpenCodeAdapter.js';
import { createOpenCodeConfig, createOpenCodeFetchMock, makeOpenCode } from './helpers/opencodeMocks.js';

test('LocalOpenCodeAdapter conecta, lista conversaciones y normaliza mensajes', async () => {
  const { adapter, fetchMock } = makeOpenCode();
  try {
    const status = await adapter.getRuntimeStatus();
    assert.equal(status.available, true);
    assert.equal(status.mode, 'desktop');
    assert.equal(status.detail, 'OpenCode Desktop (http://127.0.0.1:9999)');

    const convs = await adapter.listConversations(30);
    assert.equal(convs.length, 2);
    assert.equal(convs[0]?.id, 's1');
    assert.equal(convs[0]?.harnessId, 'opencode');
    assert.equal(convs[0]?.title, 'Refactor');
    assert.equal(convs[0]?.summary, 'build · gpt-5');
    assert.equal(convs[0]?.runState, 'running');
    assert.equal(convs[0]?.archived, false);
    assert.deepEqual(convs[0]?.tags, ['backend']);
    assert.equal(convs[0]?.updateTime, new Date(1700000001000).toISOString());
    assert.equal(convs[1]?.id, 's2');
    assert.equal(convs[1]?.title, 'Sesión s2');
    assert.equal(convs[1]?.runState, 'idle');

    const msgs = await adapter.getMessages('s1', 25);
    assert.deepEqual(
      msgs.map((m) => ({ id: m.id, role: m.role, text: m.text })),
      [
        { id: 'mu', role: 'user', text: 'Hola' },
        { id: 'ma', role: 'assistant', text: 'Respuesta' },
      ]
    );
    const alias = await adapter.getConversationMessages('s1', 5);
    assert.equal(alias.length, 2);
    assert.ok(fetchMock.calls.some((c) => c.path === '/api/session/s1/message?limit=25&order=desc'));
    assert.deepEqual(await adapter.getMessages('', 10), []);
  } finally {
    adapter.dispose();
  }
});

test('LocalOpenCodeAdapter lista modelos/agentes y aplica modelo, agente y archivado', async () => {
  const { adapter, fetchMock } = makeOpenCode();
  try {
    const models = await adapter.listModels();
    assert.deepEqual(models, [
      { id: 'openai::gpt-5', label: 'GPT-5 (openai)', providerID: 'openai', modelId: 'gpt-5' },
      {
        id: 'anthropic::claude-4',
        label: 'Claude 4 (anthropic)',
        providerID: 'anthropic',
        modelId: 'claude-4',
      },
    ]);
    const agents = await adapter.listAgents();
    assert.deepEqual(agents, ['build', 'plan']);

    await adapter.setModel('openai::gpt-5', 's1');
    assert.deepEqual(
      fetchMock.calls.filter((c) => c.path === '/api/session/s1/model').at(-1)?.body,
      { model: { id: 'gpt-5', providerID: 'openai' } }
    );
    // Resuelve por modelId del catálogo cuando no se usa provider::modelo.
    await adapter.setModel('claude-4', 's1');
    assert.deepEqual(
      fetchMock.calls.filter((c) => c.path === '/api/session/s1/model').at(-1)?.body,
      { model: { id: 'claude-4', providerID: 'anthropic' } }
    );
    await assert.rejects(
      () => adapter.setModel('inexistente', 's1'),
      /Modelo no encontrado en OpenCode/
    );

    const agentCallsBefore = fetchMock.calls.filter((c) => c.path.endsWith('/agent')).length;
    await adapter.setAgent('   ', 's1');
    assert.equal(fetchMock.calls.filter((c) => c.path.endsWith('/agent')).length, agentCallsBefore);
    await adapter.setAgent('plan', 's1');
    assert.deepEqual(
      fetchMock.calls.filter((c) => c.path === '/api/session/s1/agent').at(-1)?.body,
      { agent: 'plan' }
    );

    // Sin conversationId no llama endpoints de sesión.
    const modelCallsBefore = fetchMock.calls.filter((c) => c.path.endsWith('/model')).length;
    await adapter.setModel('openai::gpt-5');
    assert.equal(fetchMock.calls.filter((c) => c.path.endsWith('/model')).length, modelCallsBefore);

    await adapter.updateConversation('s1', { archived: true });
    const patch = fetchMock.calls.filter((c) => c.method === 'PATCH').at(-1);
    assert.equal(patch?.path, '/api/session/s1');
    assert.deepEqual(patch?.body, { archived: true });
  } finally {
    adapter.dispose();
  }

  const cli = makeOpenCode({ adapter: { forceDialect: 'cli' } });
  try {
    // En CLI updateConversation es no-op.
    await cli.adapter.updateConversation('s1', { archived: true });
    assert.equal(cli.fetchMock.calls.filter((c) => c.method === 'PATCH').length, 0);
    const cliModels = await cli.adapter.listModels();
    assert.deepEqual(cliModels, [
      { id: 'openai::gpt-5', label: 'GPT-5 (OpenAI)', providerID: 'openai', modelId: 'gpt-5' },
    ]);
    const cliStatus = await cli.adapter.getRuntimeStatus();
    assert.equal(cliStatus.mode, 'cli');
    assert.equal(cliStatus.detail, 'openCode CLI (http://127.0.0.1:9999)');
  } finally {
    cli.adapter.dispose();
  }
});

test('LocalOpenCodeAdapter envía prompts por dialecto, crea sesiones e interrumpe', async () => {
  const rune = makeOpenCode({ values: { model: 'openai::gpt-5', agent: 'build' } });
  try {
    await rune.adapter.sendPrompt({ prompt: 'Hola', conversationId: 's1', clientMsgId: 'msg_123' });
    assert.deepEqual(
      rune.fetchMock.calls.filter((c) => c.path === '/api/session/s1/prompt').at(-1)?.body,
      {
        text: 'Hola',
        prompt: { text: 'Hola' },
        delivery: 'steer',
        id: 'msg_123',
      }
    );
    await rune.adapter.sendPromptToActiveWindow('Sigue');
    assert.ok(rune.fetchMock.calls.some((c) => c.path === '/api/session/s_new/prompt'));

    // Sin conversationId crea sesión con modelo/agente configurados y envía el prompt.
    await rune.adapter.sendPrompt({ prompt: 'Nuevo hilo' });
    const creates = rune.fetchMock.calls.filter(
      (c) => c.path === '/api/session' && c.method === 'POST'
    );
    assert.deepEqual(creates.at(-1)?.body, {
      agent: 'build',
      model: { id: 'gpt-5', providerID: 'openai' },
      title: 'Nuevo hilo',
    });
    assert.deepEqual(
      rune.fetchMock.calls.filter((c) => c.path === '/api/session/s_new/prompt').at(-1)?.body,
      { text: 'Nuevo hilo', prompt: { text: 'Nuevo hilo' }, delivery: 'steer' }
    );

    // createConversation en Rune incluye título y envía el prompt inicial.
    const created = await rune.adapter.createConversation({
      prompt: 'Arreglar build',
      title: 'Build',
      model: 'anthropic::claude-4',
      agent: 'plan',
    });
    assert.equal(created.id, 's_new');
    assert.equal(created.harnessId, 'opencode');
    assert.equal(created.title, 'Build');
    assert.deepEqual(
      rune.fetchMock.calls
        .filter((c) => c.path === '/api/session' && c.method === 'POST')
        .at(-1)?.body,
      {
        agent: 'plan',
        model: { id: 'claude-4', providerID: 'anthropic' },
        title: 'Build',
      }
    );
    assert.deepEqual(
      rune.fetchMock.calls.filter((c) => c.path === '/api/session/s_new/prompt').at(-1)?.body,
      { text: 'Arreglar build', prompt: { text: 'Arreglar build' }, delivery: 'steer' }
    );

    await rune.adapter.interrupt('s1');
    assert.ok(
      rune.fetchMock.calls.some((c) => c.path === '/api/session/s1/interrupt' && c.method === 'POST')
    );
    await assert.rejects(() => rune.adapter.sendPrompt({ prompt: '   ' }), /Prompt vacío/);
  } finally {
    rune.adapter.dispose();
  }

  const cli = makeOpenCode({ adapter: { forceDialect: 'cli' }, values: { delivery: 'queue' } });
  try {
    await cli.adapter.sendPrompt({ prompt: 'Hola CLI', conversationId: 's1' });
    assert.deepEqual(
      cli.fetchMock.calls.filter((c) => c.path === '/api/session/s1/prompt').at(-1)?.body,
      { prompt: { text: 'Hola CLI' }, delivery: 'queue' }
    );
    // clientMsgId sin prefijo msg_ no se envía al servidor.
    await cli.adapter.sendPrompt({
      prompt: 'Otro',
      conversationId: 's1',
      clientMsgId: 'custom_1',
    });
    assert.deepEqual(
      cli.fetchMock.calls.filter((c) => c.path === '/api/session/s1/prompt').at(-1)?.body,
      { prompt: { text: 'Otro' }, delivery: 'queue' }
    );
  } finally {
    cli.adapter.dispose();
  }
});

test('LocalOpenCodeAdapter resuelve contraseña desde config o service.json', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'artag-oc-home-'));
  try {
    fs.mkdirSync(path.join(dir, '.config', 'opencode'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, '.config', 'opencode', 'service.json'),
      JSON.stringify({ password: 'svc-pass', port: 9999 }),
      'utf8'
    );
    const baseValues = {
      enabled: true,
      mode: 'url',
      url: 'http://127.0.0.1:9999',
      port: 4096,
      directory: '',
      model: '',
      agent: '',
      delivery: 'steer',
      autoStart: false,
    };

    const fetchMock = createOpenCodeFetchMock();
    const cfg = createOpenCodeConfig(baseValues);
    const adapter = new LocalOpenCodeAdapter(cfg.port, {
      homeDir: dir,
      baseUrl: 'http://127.0.0.1:9999',
      skipDiscovery: true,
      forceDialect: 'rune',
      sseEnabled: false,
      modelsCacheMs: 0,
      fetchImpl: fetchMock.fetchImpl,
    });
    try {
      const status = await adapter.getRuntimeStatus();
      assert.equal(status.available, true);
      assert.equal(
        fetchMock.calls[0]?.auth,
        `Basic ${Buffer.from('opencode:svc-pass').toString('base64')}`
      );
    } finally {
      adapter.dispose();
    }

    // El secreto guardado en configuración tiene prioridad sobre service.json.
    const fetchMock2 = createOpenCodeFetchMock();
    const cfg2 = createOpenCodeConfig(baseValues, { password: 'cfg-pass' });
    const adapter2 = new LocalOpenCodeAdapter(cfg2.port, {
      homeDir: dir,
      baseUrl: 'http://127.0.0.1:9999',
      skipDiscovery: true,
      forceDialect: 'rune',
      sseEnabled: false,
      fetchImpl: fetchMock2.fetchImpl,
    });
    try {
      await adapter2.getRuntimeStatus();
      assert.equal(
        fetchMock2.calls[0]?.auth,
        `Basic ${Buffer.from('opencode:cfg-pass').toString('base64')}`
      );
    } finally {
      adapter2.dispose();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('LocalOpenCodeAdapter reporta offline, desactivado y errores HTTP', async () => {
  const offlineFetch = (async () => new Response('mantenimiento', { status: 503 })) as typeof fetch;
  const cfg = createOpenCodeConfig({
    enabled: true,
    mode: 'url',
    url: 'http://127.0.0.1:9',
    port: 4096,
    directory: '',
    model: '',
    agent: '',
    delivery: 'steer',
    autoStart: false,
  });
  const adapter = new LocalOpenCodeAdapter(cfg.port, {
    baseUrl: 'http://127.0.0.1:9',
    skipDiscovery: true,
    forceDialect: 'rune',
    password: '',
    sseEnabled: false,
    fetchImpl: offlineFetch,
  });
  try {
    const status = await adapter.getRuntimeStatus();
    assert.equal(status.available, false);
    assert.equal(status.mode, 'offline');
    assert.match(status.detail, /HTTP 503/);
    await assert.rejects(() => adapter.listConversations(10), /HTTP 503/);
    assert.deepEqual(await adapter.listModels(), []);
    assert.deepEqual(await adapter.listAgents(), []);
  } finally {
    adapter.dispose();
  }

  // Tras dispose ya no conecta.
  const disposed = await adapter.getRuntimeStatus();
  assert.equal(disposed.available, false);

  const disabled = makeOpenCode({ values: { enabled: false } });
  try {
    const status = await disabled.adapter.getRuntimeStatus();
    assert.deepEqual(status, {
      available: false,
      mode: 'disabled',
      detail: 'Desactivado en configuración',
    });
    assert.equal(disabled.fetchMock.calls.length, 0);
  } finally {
    disabled.adapter.dispose();
  }
});
