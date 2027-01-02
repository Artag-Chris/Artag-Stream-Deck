import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CHANNEL_PROFILES, type ChannelProfile } from '@artag/contracts';
import { VideoFactoryService } from '../src/application/modules/videoFactory/VideoFactoryService.js';
import { LocalVideoFactoryStore } from '../src/infrastructure/adapters/out/videoFactory/LocalVideoFactoryStore.js';

describe('VideoFactoryService & LocalVideoFactoryStore', () => {
  it('seeds default channel profile, runs all 7 phases end-to-end and persists jobs', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'artag-vf-'));
    try {
      const store = new LocalVideoFactoryStore(tmpDir);
      const service = new VideoFactoryService(store);

      const profiles = await service.listProfiles();
      assert.equal(profiles.length, 1);
      assert.equal(profiles[0].id, 'artag-test-es');

      const job = await service.startJob({
        channelId: 'artag-test-es',
        topic: 'OBS H.264',
        format: 'short_vertical',
      });

      assert.equal(job.status, 'completed');
      assert.equal(job.phases.every((p) => p.status === 'approved'), true);
      assert.equal(typeof job.totalDurationMs, 'number');
      assert.equal(job.totalRetries, 0);

      const designOut = job.phases.find((p) => p.phase === 'design_thumbnail')?.output as {
        thumbnailVariants?: Array<{ id: string }>;
        variationStyle?: { transitionStyle: string };
      };
      assert.equal(designOut.thumbnailVariants?.length, 3);
      assert.ok(designOut.variationStyle?.transitionStyle);

      const loaded = await service.getJob(job.id);
      assert.ok(loaded);
      assert.equal(loaded.status, 'completed');

      const jobs = await service.listJobs();
      assert.equal(jobs.length, 1);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports adding extra channels and blocks path traversal IDs', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'artag-vf-multi-'));
    try {
      const store = new LocalVideoFactoryStore(tmpDir);
      const service = new VideoFactoryService(store);

      const secondChannel: ChannelProfile = {
        ...DEFAULT_CHANNEL_PROFILES[0],
        id: 'canal-2-gaming',
        name: 'Canal Gaming',
        niche: 'Videojuegos y mods',
      };
      await service.upsertProfile(secondChannel);

      const profiles = await service.listProfiles();
      assert.equal(profiles.length, 2);

      const badJob = await service
        .startJob({
          channelId: '../../evil',
          topic: 'test',
          format: 'short_vertical',
        })
        .catch((err) => err);
      assert.ok(badJob instanceof Error);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
