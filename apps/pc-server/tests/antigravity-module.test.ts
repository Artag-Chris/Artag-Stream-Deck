import test from 'node:test';
import assert from 'node:assert/strict';
import type { AntigravityConversation } from '@artag/contracts';
import { AntigravityModule } from '../src/application/modules/antigravity/AntigravityModule.js';
import type { WindowControlPort } from '../src/domain/ports/out/WindowControlPort.js';
import type { AntigravityPort } from '../src/domain/ports/out/AntigravityPort.js';

function createAntigravityMocks() {
  const calls: string[] = [];
  let convs: AntigravityConversation[] = [
    {
      id: 'conv-1',
      title: 'Refactor Auth',
      summary: 'Refactors auth flow',
      runState: 'RUN_STATE_RUNNING',
      pinned: false,
      starred: false,
      archived: false,
      tags: [],
      updateTime: '2026-12-13T20:00:00Z',
    },
  ];

  const windowControl: WindowControlPort = {
    async focusWindowByTitle(hints) {
      calls.push(`focusTitle:${hints.join(',')}`);
      return true;
    },
    async focusWindowByProcess(procs) {
      calls.push(`focusProc:${procs.join(',')}`);
      return true;
    },
    async openUrl() {},
    async sendMediaKey() {},
    dispose() {},
  };

  const port: AntigravityPort = {
    isApiConfigured: () => true,
    async listConversations() {
      return convs.map((c) => ({ ...c }));
    },
    async getConversationMessages(id) {
      return [
        { id: 'u_1', role: 'user', text: `Hola desde ${id}`, createdAt: '2026-12-13T20:00:00Z' },
        { id: 'a_2', role: 'assistant', text: 'Respuesta de prueba', createdAt: '2026-12-13T20:00:05Z' },
      ];
    },
    async sendPromptToActiveWindow(prompt) {
      calls.push(`activeWindow:${prompt}`);
    },
    async createConversation(input) {
      calls.push(`create:${input.model}:${input.prompt}`);
      const created: AntigravityConversation = {
        id: 'conv-2',
        title: input.title || input.prompt.slice(0, 30),
        summary: '',
        runState: 'RUN_STATE_RUNNING',
        pinned: false,
        starred: false,
        archived: false,
        tags: ['stream-deck'],
        updateTime: new Date().toISOString(),
      };
      convs = [created, ...convs];
      return created;
    },
    async updateConversation(id, annotations) {
      calls.push(`update:${id}:${JSON.stringify(annotations)}`);
      convs = convs.map((c) => (c.id === id ? { ...c, ...annotations } : c));
      return convs.find((c) => c.id === id)!;
    },
  };

  return {
    calls,
    windowControl,
    port,
    finishConv(id: string) {
      convs = convs.map((c) => (c.id === id ? { ...c, runState: 'RUN_STATE_IDLE' } : c));
    },
  };
}

test('AntigravityModule detects RUNNING -> IDLE transition and emits completion notification', async () => {
  const { windowControl, port, finishConv } = createAntigravityMocks();
  const mod = new AntigravityModule(windowControl, port, false);

  await mod.pollConversations();
  assert.equal(mod.getState().runningCount, 1);
  assert.equal(mod.getState().lastNotification, null);

  finishConv('conv-1');
  await mod.pollConversations();
  assert.equal(mod.getState().runningCount, 0);
  assert.ok(mod.getState().lastNotification);
  assert.equal(mod.getState().lastNotification?.title, 'Refactor Auth');
});

test('AntigravityModule creates new prompt conversation and pins existing one', async () => {
  const { calls, windowControl, port } = createAntigravityMocks();
  const mod = new AntigravityModule(windowControl, port, false);

  await mod.onOpen();
  const res = await mod.executeAction('create_prompt', {
    title: 'Tests',
    prompt: 'Corre todos los tests',
    model: 'pro',
  });
  assert.equal(res.ok, true);
  assert.ok(calls.some((c) => c.startsWith('create:pro:Corre todos los tests')));

  const pinRes = await mod.executeAction('toggle_pin', { id: 'conv-1' });
  assert.equal(pinRes.ok, true);
  assert.ok(calls.some((c) => c.includes('update:conv-1:{"pinned":true}')));

  const selRes = await mod.executeAction('select_conversation', { id: 'conv-1' });
  assert.equal(selRes.ok, true);
  assert.equal(mod.getState().selectedMessages.length, 2);

  const sendRes = await mod.executeAction('send_to_active_window', { prompt: 'Sigue con el plan' });
  assert.equal(sendRes.ok, true);
  assert.ok(calls.includes('activeWindow:Sigue con el plan'));
});
