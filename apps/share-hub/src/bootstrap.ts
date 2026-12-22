import path from 'node:path';
import { SHARE_DEFAULTS } from '@artag/contracts';
import { ShareHubService } from './application/services/ShareHubService.js';
import { HttpWsShareGateway } from './infrastructure/adapters/in/HttpWsShareGateway.js';
import { HttpWolRelayAdapter } from './infrastructure/adapters/out/HttpWolRelayAdapter.js';
import { S3ObjectStorageAdapter } from './infrastructure/adapters/out/S3ObjectStorageAdapter.js';
import { SqliteShareRepositoryAdapter } from './infrastructure/adapters/out/SqliteShareRepositoryAdapter.js';
import { TailscaleCliIdentityAdapter } from './infrastructure/adapters/out/TailscaleCliIdentityAdapter.js';

export interface ShareHubRuntime {
  service: ShareHubService;
  gateway: HttpWsShareGateway;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function createShareHubRuntime(): ShareHubRuntime {
  const dataDir = process.env.SHARE_HUB_DATA_DIR || path.resolve(process.cwd(), 'data');
  const dbPath = path.join(dataDir, 'share-hub.sqlite');
  const port = Number(process.env.SHARE_HUB_PORT || 3032);
  const host = process.env.SHARE_HUB_HOST || '127.0.0.1';
  const bucket = process.env.S3_BUCKET || 'artag-share';

  const maxFileBytes = Number(process.env.SHARE_MAX_FILE_BYTES || SHARE_DEFAULTS.maxFileBytes);
  const quotaBytes = Number(process.env.SHARE_QUOTA_BYTES || SHARE_DEFAULTS.quotaBytes);
  const ttlDays = Number(process.env.SHARE_TTL_DAYS || SHARE_DEFAULTS.ttlDays);

  const repo = new SqliteShareRepositoryAdapter(dbPath);
  const storage = new S3ObjectStorageAdapter({
    endpoint: process.env.S3_ENDPOINT || 'http://127.0.0.1:9000',
    publicEndpoint: process.env.S3_PUBLIC_ENDPOINT || `http://${host}:9000`,
    region: process.env.S3_REGION || 'us-east-1',
    bucket,
    accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
  });
  const tailnet = new TailscaleCliIdentityAdapter();
  const wol = new HttpWolRelayAdapter(
    process.env.WOL_RELAY_URL || 'http://127.0.0.1:3031',
    process.env.WOL_RELAY_TOKEN_FILE || '/opt/artag-wol-relay/token.txt',
  );

  const service = new ShareHubService(repo, storage, tailnet, wol, {
    version: '0.1.0',
    bucket,
    limits: { maxFileBytes, quotaBytes, ttlDays },
    expectedTailnetLogin: process.env.EXPECTED_TAILNET_LOGIN || undefined,
  });

  const gateway = new HttpWsShareGateway(service, {
    host,
    port,
    allowLoopback: true,
  });

  return {
    service,
    gateway,
    async start(): Promise<void> {
      const storageReady = await service.ensureStorageReady();
      if (!storageReady) {
        console.warn('[share-hub] Warning: S3 bucket not ready yet (continuing startup)');
      }
      await gateway.start();
      console.log(`[share-hub] Listening on http://${host}:${port} (bucket=${bucket}, ttl=${ttlDays}d)`);
    },
    async stop(): Promise<void> {
      await gateway.stop();
      repo.close();
    },
  };
}
