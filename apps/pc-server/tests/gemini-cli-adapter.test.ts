import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { LocalGeminiCliAdapter } from '../src/infrastructure/adapters/out/gemini/LocalGeminiCliAdapter.js';

test('LocalGeminiCliAdapter creates conversation, stores messages and handles model selection', async () => {
  const storePath = path.join(os.tmpdir(), `gem-test-${Date.now()}.json`);
  const adapter = new LocalGeminiCliAdapter({
    storePath,
    runner: async (prompt, opts) => ({
      ok: true,
      output: `[${opts.model}] Respuesta a: ${prompt}`,
    }),
  });

  await adapter.setModel('gemini-2.5-pro');
  const status = await adapter.getRuntimeStatus();
  assert.equal(status.available, true);

  const conv = await adapter.createConversation({ prompt: 'Hola Gemini' });
  assert.equal(conv.harnessId, 'gemini-cli');
  assert.equal(conv.outcome, 'succeeded');

  const msgs = await adapter.getMessages(conv.id);
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0]?.role, 'user');
  assert.match(msgs[1]?.text || '', /gemini-2\.5-pro/);
});

test('LocalGeminiCliAdapter records failure outcome and throws error message', async () => {
  const storePath = path.join(os.tmpdir(), `gem-err-${Date.now()}.json`);
  const adapter = new LocalGeminiCliAdapter({
    storePath,
    runner: async () => ({
      ok: false,
      output: '',
      error: '429 RESOURCE_EXHAUSTED',
    }),
  });

  await assert.rejects(() => adapter.createConversation({ prompt: 'Test' }), /429/);
  const list = await adapter.listConversations();
  assert.equal(list[0]?.outcome, 'failed');
});
