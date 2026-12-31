import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AlertConfig } from '@artag/contracts';
import type { AlertsStorePort } from '../../../../domain/ports/out/AlertsStorePort.js';
import { writeSecretJsonAtomic } from '../../../utils/secureFile.js';

function defaultAlertsPath(): string {
  const base = process.env.APPDATA || path.join(os.homedir(), '.artag-stream-deck');
  return path.join(base, 'ArtagStreamDeck', 'alert-rules.json');
}

export class LocalAlertsStore implements AlertsStorePort {
  private readonly filePath: string;

  constructor(customPath?: string) {
    this.filePath = customPath || defaultAlertsPath();
  }

  load(): Partial<AlertConfig> | null {
    try {
      if (!fs.existsSync(this.filePath)) return null;
      return JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<AlertConfig>;
    } catch {
      return null;
    }
  }

  save(config: AlertConfig): void {
    writeSecretJsonAtomic(this.filePath, config);
  }
}
