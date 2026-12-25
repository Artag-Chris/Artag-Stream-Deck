import fs from 'fs';
import os from 'os';
import path from 'path';
import type { DeviceOverride, PeripheralCategory } from '@artag/contracts';
import type { DeviceOverridesPort } from '../../../../domain/ports/out/DeviceOverridesPort.js';

interface OverridesFile {
  version?: number;
  items?: Record<string, DeviceOverride>;
}

const VALID_CATEGORIES = new Set<PeripheralCategory>([
  'audio',
  'gamepad',
  'mouse',
  'keyboard',
  'watch',
  'display',
  'storage',
  'phone',
  'other',
]);

export interface LocalDeviceOverridesOptions {
  baseDir?: string;
}

export class LocalDeviceOverridesAdapter implements DeviceOverridesPort {
  private readonly filePath: string;
  private cache: Record<string, DeviceOverride> | null = null;

  constructor(options: LocalDeviceOverridesOptions = {}) {
    const baseDir =
      options.baseDir ||
      (process.env.APPDATA
        ? path.join(process.env.APPDATA, 'ArtagStreamDeck')
        : path.join(os.homedir(), '.config', 'artag-stream-deck'));
    this.filePath = path.join(baseDir, 'device-overrides.json');
  }

  private load(): Record<string, DeviceOverride> {
    if (this.cache) return this.cache;
    try {
      if (!fs.existsSync(this.filePath)) {
        this.cache = {};
        return this.cache;
      }
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as OverridesFile;
      const items: Record<string, DeviceOverride> = {};
      if (parsed?.items && typeof parsed.items === 'object') {
        for (const [key, value] of Object.entries(parsed.items)) {
          if (!value || typeof value !== 'object') continue;
          const clean: DeviceOverride = {};
          if (typeof value.alias === 'string' && value.alias.trim()) {
            clean.alias = value.alias.trim().slice(0, 64);
          }
          if (typeof value.category === 'string' && VALID_CATEGORIES.has(value.category as PeripheralCategory)) {
            clean.category = value.category as PeripheralCategory;
          }
          if (typeof value.protected === 'boolean') {
            clean.protected = value.protected;
          }
          if (Object.keys(clean).length > 0) {
            items[key] = clean;
          }
        }
      }
      this.cache = items;
      return items;
    } catch {
      this.cache = {};
      return this.cache;
    }
  }

  private persist(items: Record<string, DeviceOverride>): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, items }, null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // avoid blocking UI on override write failure
    }
  }

  get(key: string): DeviceOverride | undefined {
    const item = this.load()[key];
    return item ? { ...item } : undefined;
  }

  set(key: string, patch: DeviceOverride): DeviceOverride {
    const items = this.load();
    const next: DeviceOverride = { ...(items[key] || {}) };
    if (patch.alias !== undefined) {
      const trimmed = patch.alias.trim().slice(0, 64);
      if (trimmed) next.alias = trimmed;
      else delete next.alias;
    }
    if (patch.category !== undefined) {
      if (VALID_CATEGORIES.has(patch.category)) next.category = patch.category;
      else delete next.category;
    }
    if (typeof patch.protected === 'boolean') {
      if (patch.protected) next.protected = true;
      else delete next.protected;
    }
    if (Object.keys(next).length === 0) {
      delete items[key];
    } else {
      items[key] = next;
    }
    this.persist(items);
    return { ...next };
  }

  delete(key: string): void {
    const items = this.load();
    if (!(key in items)) return;
    delete items[key];
    this.persist(items);
  }
}
