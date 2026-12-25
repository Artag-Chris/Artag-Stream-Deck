import fs from 'fs';
import os from 'os';
import path from 'path';
import type { DeviceProfile, DeviceProfileRule } from '@artag/contracts';
import type { DeviceProfilesPort } from '../../../../domain/ports/out/DeviceProfilesPort.js';

interface ProfilesFile {
  version?: number;
  items?: DeviceProfile[];
}

export interface LocalDeviceProfilesOptions {
  baseDir?: string;
}

function normalizeRules(raw: unknown): DeviceProfileRule[] {
  if (!Array.isArray(raw)) return [];
  const rules: DeviceProfileRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const deviceKey = typeof r.deviceKey === 'string' ? r.deviceKey.trim() : '';
    const deviceName = typeof r.deviceName === 'string' ? r.deviceName.trim() : '';
    const targetHostId = typeof r.targetHostId === 'string' ? r.targetHostId.trim() : '';
    if (!deviceKey || !deviceName || !targetHostId) continue;
    const address =
      typeof r.address === 'string' && r.address.trim()
        ? r.address.replace(/[^0-9A-Fa-f]/g, '').toUpperCase()
        : undefined;
    rules.push({
      deviceKey,
      deviceName: deviceName.slice(0, 64),
      address,
      targetHostId,
    });
  }
  return rules;
}

export class LocalDeviceProfilesAdapter implements DeviceProfilesPort {
  private readonly filePath: string;
  private cache: DeviceProfile[] | null = null;

  constructor(options: LocalDeviceProfilesOptions = {}) {
    const baseDir =
      options.baseDir ||
      (process.env.APPDATA
        ? path.join(process.env.APPDATA, 'ArtagStreamDeck')
        : path.join(os.homedir(), '.config', 'artag-stream-deck'));
    this.filePath = path.join(baseDir, 'device-profiles.json');
  }

  private load(): DeviceProfile[] {
    if (this.cache) return this.cache;
    try {
      if (!fs.existsSync(this.filePath)) {
        this.cache = [];
        return this.cache;
      }
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as ProfilesFile;
      const items: DeviceProfile[] = [];
      if (Array.isArray(parsed?.items)) {
        for (const entry of parsed.items) {
          if (!entry || typeof entry !== 'object') continue;
          const id = typeof entry.id === 'string' ? entry.id.trim() : '';
          const name = typeof entry.name === 'string' ? entry.name.trim().slice(0, 48) : '';
          const rules = normalizeRules(entry.rules);
          if (!id || !name || !rules.length) continue;
          items.push({
            id,
            name,
            rules,
            createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : Date.now(),
          });
        }
      }
      this.cache = items;
      return items;
    } catch {
      this.cache = [];
      return this.cache;
    }
  }

  private persist(items: DeviceProfile[]): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, items }, null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // avoid blocking UI on profile write failure
    }
  }

  list(): DeviceProfile[] {
    return this.load().map((p) => ({ ...p, rules: p.rules.map((r) => ({ ...r })) }));
  }

  save(profile: DeviceProfile): DeviceProfile {
    const items = this.load();
    const clean: DeviceProfile = {
      id: profile.id.trim(),
      name: profile.name.trim().slice(0, 48),
      rules: normalizeRules(profile.rules),
      createdAt: profile.createdAt || Date.now(),
    };
    const idx = items.findIndex((p) => p.id === clean.id);
    if (idx >= 0) items[idx] = clean;
    else items.push(clean);
    this.persist(items);
    return { ...clean, rules: clean.rules.map((r) => ({ ...r })) };
  }

  delete(id: string): void {
    const items = this.load();
    const next = items.filter((p) => p.id !== id);
    if (next.length === items.length) return;
    this.cache = next;
    this.persist(next);
  }
}
