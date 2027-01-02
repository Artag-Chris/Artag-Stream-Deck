import type {
  ChannelProfile,
  MediaAssetKind,
  VideoFactoryFormat,
  VideoFactoryJob,
  VideoFactoryPhaseId,
} from '@artag/contracts';
import { MediaAssetAuditor } from '../../../infrastructure/adapters/out/media/MediaAssetAuditor.js';
import { LocalVideoFactoryStore } from '../../../infrastructure/adapters/out/videoFactory/LocalVideoFactoryStore.js';
import { createDefaultPhaseRunners } from './phaseRunners.js';
import { QualityGateEngine, type VideoFactoryEventListener } from './QualityGateEngine.js';

export interface StartVideoFactoryJobInput {
  channelId: string;
  topic: string;
  format: VideoFactoryFormat;
  assets?: Array<{ path: string; kind: MediaAssetKind }>;
  maxIterations?: number;
}

export class VideoFactoryService {
  private readonly engine: QualityGateEngine;
  private readonly jobAssets = new Map<string, Array<{ path: string; kind: MediaAssetKind }>>();

  constructor(
    private readonly store: LocalVideoFactoryStore = new LocalVideoFactoryStore(),
    private readonly auditor: MediaAssetAuditor = new MediaAssetAuditor()
  ) {
    this.engine = new QualityGateEngine(this.store);
    const runners = createDefaultPhaseRunners({
      auditor: this.auditor,
      getJobAssets: (jobId) => this.jobAssets.get(jobId) ?? [],
    });
    for (const [phase, runner] of Object.entries(runners)) {
      this.engine.registerPhase(phase as VideoFactoryPhaseId, runner);
    }
  }

  subscribe(listener: VideoFactoryEventListener): () => void {
    return this.engine.subscribe(listener);
  }

  listProfiles(): Promise<ChannelProfile[]> {
    return this.store.listProfiles();
  }

  upsertProfile(profile: ChannelProfile): Promise<void> {
    return this.store.saveProfile(profile);
  }

  listJobs(): Promise<VideoFactoryJob[]> {
    return this.store.listJobs();
  }

  getJob(id: string): Promise<VideoFactoryJob | null> {
    return this.store.getJob(id);
  }

  async startJob(input: StartVideoFactoryJobInput): Promise<VideoFactoryJob> {
    const channel = await this.store.getProfile(input.channelId);
    if (!channel) {
      throw new Error(`Perfil de canal no encontrado: "${input.channelId}"`);
    }
    const id = `vf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (input.assets && input.assets.length > 0) {
      this.jobAssets.set(id, input.assets);
    }
    const job = this.engine.createJob({
      id,
      channel,
      topic: input.topic,
      format: input.format,
      maxIterations: input.maxIterations ?? 3,
    });
    return this.engine.runJob(job, channel);
  }

  async retryPhase(jobId: string, phase: VideoFactoryPhaseId): Promise<VideoFactoryJob> {
    const job = await this.store.getJob(jobId);
    if (!job) throw new Error(`Job no encontrado: "${jobId}"`);
    const channel = await this.store.getProfile(job.channelId);
    if (!channel) throw new Error(`Perfil de canal no encontrado: "${job.channelId}"`);

    const target = job.phases.find((p) => p.phase === phase);
    if (target) {
      target.iterations = 0;
      target.status = 'retrying';
    }
    return this.engine.runJob(job, channel, phase);
  }
}
