import type { DeviceProfile } from '@artag/contracts';

export interface DeviceProfilesPort {
  list(): DeviceProfile[];
  save(profile: DeviceProfile): DeviceProfile;
  delete(id: string): void;
}
