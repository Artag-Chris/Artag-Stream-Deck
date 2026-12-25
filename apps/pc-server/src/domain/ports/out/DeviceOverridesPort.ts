import type { DeviceOverride } from '@artag/contracts';

export interface DeviceOverridesPort {
  get(key: string): DeviceOverride | undefined;
  set(key: string, patch: DeviceOverride): DeviceOverride;
  delete(key: string): void;
}
