import type { StandbyConfig } from '@artag/contracts';

export interface StandbyConfigPort {
  load(): StandbyConfig;
  save(config: StandbyConfig): void;
}
