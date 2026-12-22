import assert from 'node:assert/strict';
import test from 'node:test';
import { SHARE_DEFAULTS } from '@artag/contracts';
import { ShareHubService } from '../src/application/services/ShareHubService.js';
import type { ObjectStoragePort } from '../src/domain/ports/out/ObjectStoragePort.js';
import type { TailnetIdentityPort } from '../src/domain/ports/out/TailnetIdentityPort.js';
import type { WolRelayPort } from '../src/domain/ports/out/WolRelayPort.js';
import { SqliteShareRepositoryAdapter } from '../src/infrastructure/adapters/out/SqliteShareRepositoryAdapter.js';

function createMocks(overrides?: {
  tailnetLogin?: string;
  usedBytes?: number;
  peers?: { id: string; hostname: string; os: string; tailscaleIp: string; online: boolean }[];
}) {
  const repo = new SqliteShareRepositoryAdapter(':memory:');
  const storage: ObjectStoragePort = {
    async ensureBucketWithTtl() {
      return true;
    },
    async healthCheck() {
      return true;
    },
    async getUsage() {
      return { usedBytes: overrides?.usedBytes ?? 0, objectCount: 3, available: true };
    },
    presignPutObject(key: string) {
      return `http://100.83.150.114:9000/artag-share/${key}?sig=put`;
    },
    presignGetObject(key: string) {
      return `http://100.83.150.114:9000/artag-share/${key}?sig=get`;
    },
    async deleteObject() {
      return true;
    },
  };
  const tailnet: TailnetIdentityPort = {
    async getSelfIp() {
      return '100.83.150.114';
    },
    async getPeers() {
      return overrides?.peers ?? [];
    },
    async whois(ip: string) {
      return { ip, hostname: 'peer', userLogin: overrides?.tailnetLogin ?? 'scristxyz@gmail.com' };
    },
  };
  const wol: WolRelayPort = {
    async healthCheck() {
      return true;
    },
    async wake(mac: string) {
      return mac ? { ok: true } : { ok: false, error: 'missing mac' };
    },
  };
  const service = new ShareHubService(repo, storage, tailnet, wol, {
    version: '0.1.0',
    bucket: 'artag-share',
    limits: SHARE_DEFAULTS,
    expectedTailnetLogin: 'scristxyz@gmail.com',
  });
  return { repo, service };
}

test('pairing flow creates device, hashes token, and consumes code once', async () => {
  const { repo, service } = createMocks({
    peers: [{ id: '1', hostname: 'chris', os: 'windows', tailscaleIp: '100.71.105.6', online: true }],
  });
  try {
    const { code } = service.createPairingCode();
    assert.match(code, /^\d{6}$/);

    const paired = await service.pairDevice(
      { code, name: 'chris', kind: 'pc', os: 'windows', mac: '9C:6B:00:46:B1:BC' },
      '100.71.105.6',
    );
    assert.equal(paired.device.name, 'chris');
    assert.equal(paired.device.online, true);
    assert.ok(paired.token.length >= 64);

    // Token stored only as SHA-256 hash
    const stored = repo.findDeviceById(paired.device.id);
    assert.ok(stored);
    assert.notEqual(stored.tokenHash, paired.token);
    assert.equal(stored.tokenHash, service.hashToken(paired.token));

    // Auth succeeds with raw token
    const authed = service.authenticate(paired.token, '100.71.105.6');
    assert.equal(authed?.id, paired.device.id);

    // Reusing the same code fails
    await assert.rejects(() =>
      service.pairDevice({ code, name: 'other', kind: 'pc', os: 'windows' }, '100.71.105.6'),
    );
  } finally {
    repo.close();
  }
});

test('pairing rejects callers outside expected tailnet', async () => {
  const { repo, service } = createMocks({ tailnetLogin: 'stranger@example.com' });
  try {
    const { code } = service.createPairingCode();
    await assert.rejects(
      () => service.pairDevice({ code, name: 'intruder', kind: 'pc', os: 'linux' }, '100.99.99.99'),
      /tailnet autorizada/,
    );
  } finally {
    repo.close();
  }
});

test('revoked device fails authentication and wake requires MAC', async () => {
  const { repo, service } = createMocks();
  try {
    const { code } = service.createPairingCode();
    const paired = await service.pairDevice(
      { code, name: 'tablet', kind: 'android', os: 'android' },
      '100.88.133.45',
    );

    const noMacWake = await service.wakeDevice(paired.device.id);
    assert.equal(noMacWake.ok, false);

    assert.equal(service.revokeDevice(paired.device.id), true);
    assert.equal(service.authenticate(paired.token), null);
    assert.equal((await service.listDevices()).length, 0);
  } finally {
    repo.close();
  }
});

test('storage stats sets poolWarning at >= 85% quota', async () => {
  const { repo, service } = createMocks({
    usedBytes: Math.ceil(SHARE_DEFAULTS.quotaBytes * 0.9),
  });
  try {
    const stats = await service.getStorageStats();
    assert.equal(stats.poolWarning, true);
    assert.equal(stats.ttlDays, 4);
    assert.equal(stats.maxFileBytes, 10 * 1024 * 1024 * 1024);
  } finally {
    repo.close();
  }
});

test('sendTextItem delivers to target inbox, detects links, acks, and deletes', async () => {
  const { repo, service } = createMocks();
  try {
    const c1 = service.createPairingCode().code;
    const c2 = service.createPairingCode().code;
    const d1 = await service.pairDevice(
      { code: c1, name: 'chris', kind: 'pc', os: 'windows' },
      '100.71.105.6',
    );
    const d2 = await service.pairDevice(
      { code: c2, name: 'redmi', kind: 'android', os: 'android' },
      '100.117.255.107',
    );

    const { item, deliveryDeviceIds } = service.sendTextItem(d1.device.id, {
      targetDeviceIds: [d2.device.id],
      textContent: 'https://github.com/Artag-Chris/Artag-Stream-Deck',
      title: 'Repo',
    });
    assert.equal(item.kind, 'link');
    assert.deepEqual(deliveryDeviceIds, [d2.device.id]);

    const inbox = service.listInbox(d2.device.id);
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0]?.title, 'Repo');

    const acked = service.ackDelivery(d2.device.id, item.id, 'read');
    assert.equal(acked?.status, 'read');

    assert.equal(service.deleteInboxItem(d2.device.id, item.id), true);
    assert.equal(service.listInbox(d2.device.id).length, 0);
  } finally {
    repo.close();
  }
});

test('initFileUpload sanitizes path, enforces max size, completes, and returns download URL', async () => {
  const { repo, service } = createMocks();
  try {
    const c1 = service.createPairingCode().code;
    const d1 = await service.pairDevice(
      { code: c1, name: 'chris', kind: 'pc', os: 'windows' },
      '100.71.105.6',
    );

    await assert.rejects(
      () =>
        service.initFileUpload(d1.device.id, {
          fileName: 'huge.iso',
          fileSize: SHARE_DEFAULTS.maxFileBytes + 1,
        }),
      /máximo permitido/,
    );

    const init = await service.initFileUpload(d1.device.id, {
      fileName: '../../secret/demo file.zip',
      fileSize: 1024,
      mimeType: 'application/zip',
    });
    assert.equal(init.item.kind, 'file');
    assert.equal(init.item.fileName, 'demo file.zip');
    assert.ok(init.uploadUrl.includes('sig=put'));

    const done = service.completeFileUpload(d1.device.id, init.item.id);
    assert.ok(done);

    const dl = service.getFileDownloadUrl(d1.device.id, init.item.id);
    assert.ok(dl?.downloadUrl.includes('sig=get'));
  } finally {
    repo.close();
  }
});

test('pushClipboard deduplicates consecutive entries (anti-eco) and caps at 20', async () => {
  const { repo, service } = createMocks();
  try {
    const c1 = service.createPairingCode().code;
    const c2 = service.createPairingCode().code;
    const d1 = await service.pairDevice(
      { code: c1, name: 'chris', kind: 'pc', os: 'windows' },
      '100.71.105.6',
    );
    const d2 = await service.pairDevice(
      { code: c2, name: 'artagdev', kind: 'pc', os: 'windows' },
      '100.84.205.88',
    );
    service.setClipboardSync(d1.device.id, true);
    service.setClipboardSync(d2.device.id, true);

    const first = service.pushClipboard(d1.device.id, 'hola tailnet');
    assert.ok(first);
    assert.equal(first.targetDeviceIds.length, 2);

    // Anti-echo: duplicate ignored
    assert.equal(service.pushClipboard(d2.device.id, 'hola tailnet'), null);

    for (let i = 0; i < 25; i++) {
      service.pushClipboard(d1.device.id, `entry-${i}`);
    }
    assert.equal(service.getClipboardHistory().length, 20);
    assert.equal(service.getClipboardHistory()[0]?.content, 'entry-24');
  } finally {
    repo.close();
  }
});
