import assert from 'node:assert/strict';
import test from 'node:test';
import { INITIAL_SHARE_STATE, type ShareState } from '@artag/contracts';
import { ShareModule } from '../src/application/modules/share/ShareModule.js';
import type { ShareHubPort, ShareStateListener } from '../src/domain/ports/out/ShareHubPort.js';

function createMockHub(): ShareHubPort & { state: ShareState } {
  const listeners = new Set<ShareStateListener>();
  const mock: ShareHubPort & { state: ShareState } = {
    state: {
      ...INITIAL_SHARE_STATE,
      hubConnected: true,
      hubUrl: 'http://100.83.150.114:3032',
      selfDeviceId: 'd1',
    },
    getSnapshot: () => mock.state,
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    start: () => {},
    refresh: async () => mock.state,
    pair: async () => ({ ok: true }),
    createPairCode: async () => ({
      code: '123456',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      hubUrl: 'http://100.83.150.114:3032',
    }),
    sendText: async (input) => {
      const item = {
        id: 'i1',
        kind: input.kind || (/^https?:\/\//i.test(input.textContent) ? 'link' : 'text'),
        senderDeviceId: 'd1',
        targetDeviceIds: input.targetDeviceIds || [],
        title: input.title,
        textContent: input.textContent,
        createdAt: new Date().toISOString(),
        expiresAt: new Date().toISOString(),
      };
      mock.state = { ...mock.state, inbox: [item, ...mock.state.inbox], unreadCount: mock.state.inbox.length + 1 };
      for (const l of listeners) l(mock.state);
      return item;
    },
    sendLocalFile: async (input) => {
      const item = {
        id: 'f1',
        kind: 'file' as const,
        senderDeviceId: 'd1',
        targetDeviceIds: input.targetDeviceIds || [],
        title: input.title || 'demo.zip',
        fileName: 'demo.zip',
        fileSize: 2048,
        createdAt: new Date().toISOString(),
        expiresAt: new Date().toISOString(),
      };
      mock.state = { ...mock.state, inbox: [item, ...mock.state.inbox], unreadCount: mock.state.inbox.length + 1 };
      for (const l of listeners) l(mock.state);
      return item;
    },
    downloadFile: async () => ({
      savedPath: 'C:\\Users\\demo\\Downloads\\ArtagShare\\demo.zip',
      fileName: 'demo.zip',
      fileSize: 2048,
    }),
    getFileDownloadUrl: async () => ({
      downloadUrl: 'http://100.83.150.114:9000/artag-share/demo.zip?sig=get',
      fileName: 'demo.zip',
      fileSize: 2048,
    }),
    openDownloadsFolder: async () => {},
    ackItem: async () => {},
    deleteItem: async (id) => {
      mock.state = { ...mock.state, inbox: mock.state.inbox.filter((i) => i.id !== id) };
      for (const l of listeners) l(mock.state);
      return true;
    },
    listFiles: async () => mock.state.hubFiles ?? [],
    deleteHubFile: async (id) => {
      mock.state = {
        ...mock.state,
        inbox: mock.state.inbox.filter((i) => i.id !== id),
        hubFiles: (mock.state.hubFiles ?? []).filter((i) => i.id !== id),
      };
      for (const l of listeners) l(mock.state);
      return true;
    },
    copyToClipboard: async () => {},
    setClipboardSync: async (enabled) => {
      mock.state = { ...mock.state, clipboardSyncEnabled: enabled };
      for (const l of listeners) l(mock.state);
    },
    pushClipboard: async (content) => Boolean(content || true),
    openUrl: async () => {},
    dispose: () => {},
  };
  return mock;
}

test('ShareModule pairs, sends text/link, copies, opens safe URLs and deletes', async () => {
  const mod = new ShareModule(createMockHub());
  assert.equal((await mod.onOpen()).ok, true);
  assert.equal((await mod.executeAction('pair', { code: '123456' })).ok, true);
  assert.equal((await mod.executeAction('send_text', { textContent: '' })).ok, false);
  assert.equal(
    (await mod.executeAction('send_text', { textContent: 'https://example.com', title: 'Test' })).ok,
    true,
  );
  assert.equal(mod.getState().inbox.length, 1);
  assert.equal((await mod.executeAction('copy_item', { text: 'hola' })).ok, true);
  assert.equal((await mod.executeAction('set_clipboard_sync', { enabled: true })).ok, true);
  assert.equal(mod.getState().clipboardSyncEnabled, true);
  assert.equal((await mod.executeAction('push_clipboard', { content: 'hola' })).ok, true);
  assert.equal((await mod.executeAction('open_item', { url: 'javascript:alert(1)' })).ok, false);
  assert.equal((await mod.executeAction('open_item', { url: 'https://example.com' })).ok, true);
  assert.equal((await mod.executeAction('send_file', { filePath: 'C:\\temp\\demo.zip' })).ok, true);
  assert.equal((await mod.executeAction('download_file', { itemId: 'f1' })).ok, true);
  assert.equal((await mod.executeAction('get_download_url', { itemId: 'f1' })).ok, true);
  assert.equal((await mod.executeAction('open_downloads')).ok, true);
  assert.equal((await mod.executeAction('list_files')).ok, true);
  assert.equal((await mod.executeAction('delete_file', { itemId: 'f1' })).ok, true);
  assert.equal((await mod.executeAction('delete_item', { itemId: 'i1' })).ok, true);
  assert.equal(mod.getState().inbox.length, 0);
  mod.dispose();
});
