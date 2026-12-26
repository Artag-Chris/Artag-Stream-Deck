import fs from 'fs';
import path from 'path';
import { INITIAL_STANDBY_CONFIG, type StandbyConfig } from '@artag/contracts';
import type { StandbyConfigPort } from '../../../../domain/ports/out/StandbyConfigPort.js';
import { writeSecretJsonAtomic } from '../../../utils/secureFile.js';

export class LocalStandbyConfigAdapter implements StandbyConfigPort {
  private readonly filePath: string;

  constructor(filePath?: string) {
    const appData = process.env.APPDATA || process.cwd();
    this.filePath = filePath || path.join(appData, 'ArtagStreamDeck', 'standby.json');
  }

  load(): StandbyConfig {
    try {
      if (!fs.existsSync(this.filePath)) return { ...INITIAL_STANDBY_CONFIG };
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<StandbyConfig>;
      return {
        ...INITIAL_STANDBY_CONFIG,
        ...raw,
      };
    } catch {
      return { ...INITIAL_STANDBY_CONFIG };
    }
  }

  save(config: StandbyConfig): void {
    writeSecretJsonAtomic(this.filePath, config);
  }
}
