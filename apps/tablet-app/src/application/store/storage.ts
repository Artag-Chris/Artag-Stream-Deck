import type { ServerProfile } from './types';

export const STORAGE_PROFILES_KEY = 'artag_pc_profiles_v2';
export const STORAGE_ACTIVE_ID_KEY = 'artag_active_pc_id_v2';
export const STORAGE_SOUND_ALERTS_KEY = 'artag_sound_alerts';
export const STORAGE_MODULE_ORDER_KEY = 'artag_module_order_v1';
export const STORAGE_PROMPT_OUTBOX_KEY = 'artag_prompt_outbox_v1';
export const STORAGE_WOL_RELAY_KEY = 'artag_wol_relay_v1';
export const LEGACY_HOST_KEY = 'artag_server_host';
export const DEFAULT_HOST = '192.168.80.11:3030';

export function loadProfiles(): { profiles: ServerProfile[]; activeId: string } {
  try {
    const raw = localStorage.getItem(STORAGE_PROFILES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ServerProfile[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        const sanitized = parsed.map((p) =>
          p.token && /^\d{6}$/.test(p.token.trim()) ? { ...p, token: undefined } : p
        );
        const savedActive = localStorage.getItem(STORAGE_ACTIVE_ID_KEY);
        const activeId = sanitized.some((p) => p.id === savedActive)
          ? savedActive!
          : sanitized[0].id;
        return { profiles: sanitized, activeId };
      }
    }
  } catch {
    // fallback to default
  }

  const legacyHost = localStorage.getItem(LEGACY_HOST_KEY) || DEFAULT_HOST;
  const initial: ServerProfile = {
    id: 'pc_default',
    name: 'PC Principal',
    address: legacyHost,
  };
  return { profiles: [initial], activeId: initial.id };
}
