import type { AlertConfig } from '@artag/contracts';

export interface AlertsStorePort {
  load(): Partial<AlertConfig> | null;
  save(config: AlertConfig): void;
}
