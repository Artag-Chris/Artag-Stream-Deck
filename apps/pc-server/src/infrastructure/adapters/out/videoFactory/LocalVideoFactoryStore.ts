import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_CHANNEL_PROFILES,
  type ChannelProfile,
  type VideoFactoryJob,
} from '@artag/contracts';
import type { VideoFactoryJobStore } from '../../../../application/modules/videoFactory/QualityGateEngine.js';

function safeId(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned || cleaned.length > 80) {
    throw new Error(`ID inválido en video-factory: "${raw}"`);
  }
  return cleaned;
}

export class LocalVideoFactoryStore implements VideoFactoryJobStore {
  private readonly baseDir: string;
  private readonly profilesDir: string;
  private readonly jobsDir: string;
  private initialized = false;

  constructor(baseDir?: string) {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    this.baseDir = baseDir ?? path.join(appData, 'ArtagStreamDeck', 'video-factory');
    this.profilesDir = path.join(this.baseDir, 'profiles');
    this.jobsDir = path.join(this.baseDir, 'jobs');
  }

  private async ensureDirs(): Promise<void> {
    if (this.initialized) return;
    await mkdir(this.profilesDir, { recursive: true });
    await mkdir(this.jobsDir, { recursive: true });
    const existing = await readdir(this.profilesDir);
    if (existing.filter((f) => f.endsWith('.json')).length === 0) {
      for (const profile of DEFAULT_CHANNEL_PROFILES) {
        await writeFile(
          path.join(this.profilesDir, `${safeId(profile.id)}.json`),
          JSON.stringify(profile, null, 2),
          'utf8'
        );
      }
    }
    this.initialized = true;
  }

  async listProfiles(): Promise<ChannelProfile[]> {
    await this.ensureDirs();
    const files = (await readdir(this.profilesDir)).filter((f) => f.endsWith('.json'));
    const profiles: ChannelProfile[] = [];
    for (const file of files) {
      try {
        const raw = await readFile(path.join(this.profilesDir, file), 'utf8');
        profiles.push(JSON.parse(raw) as ChannelProfile);
      } catch {
        // Ignora archivos corruptos individuales
      }
    }
    return profiles.sort((a, b) => a.name.localeCompare(b.name));
  }

  async getProfile(id: string): Promise<ChannelProfile | null> {
    await this.ensureDirs();
    try {
      const raw = await readFile(
        path.join(this.profilesDir, `${safeId(id)}.json`),
        'utf8'
      );
      return JSON.parse(raw) as ChannelProfile;
    } catch {
      return null;
    }
  }

  async saveProfile(profile: ChannelProfile): Promise<void> {
    await this.ensureDirs();
    const id = safeId(profile.id);
    await writeFile(
      path.join(this.profilesDir, `${id}.json`),
      JSON.stringify({ ...profile, id }, null, 2),
      'utf8'
    );
  }

  async save(job: VideoFactoryJob): Promise<void> {
    await this.ensureDirs();
    const id = safeId(job.id);
    await writeFile(
      path.join(this.jobsDir, `${id}.json`),
      JSON.stringify({ ...job, id }, null, 2),
      'utf8'
    );
  }

  async getJob(id: string): Promise<VideoFactoryJob | null> {
    await this.ensureDirs();
    try {
      const raw = await readFile(
        path.join(this.jobsDir, `${safeId(id)}.json`),
        'utf8'
      );
      return JSON.parse(raw) as VideoFactoryJob;
    } catch {
      return null;
    }
  }

  async listJobs(): Promise<VideoFactoryJob[]> {
    await this.ensureDirs();
    const files = (await readdir(this.jobsDir)).filter((f) => f.endsWith('.json'));
    const jobs: VideoFactoryJob[] = [];
    for (const file of files) {
      try {
        const raw = await readFile(path.join(this.jobsDir, file), 'utf8');
        jobs.push(JSON.parse(raw) as VideoFactoryJob);
      } catch {
        // Ignora archivos corruptos individuales
      }
    }
    return jobs.sort((a, b) => b.updatedAt - a.updatedAt);
  }
}
