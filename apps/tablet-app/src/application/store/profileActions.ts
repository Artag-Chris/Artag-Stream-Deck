import { buildHttpBaseUrl, buildWolRelayBaseUrl, resolveProfileAddress } from './urlUtils';
import type { ServerProfile } from './types';

export type ProfileAuthCheckResult =
  | { status: 'ok' }
  | { status: 'needs_auth' }
  | { status: 'unauthorized' }
  | { status: 'unreachable' };

export async function checkProfileAuthStatus(
  httpBase: string,
  token?: string
): Promise<ProfileAuthCheckResult> {
  try {
    const pingRes = await fetch(`${httpBase}/api/ping`);
    if (!pingRes.ok) return { status: 'unreachable' };
    const pingData = (await pingRes.json()) as { ok?: boolean; authRequired?: boolean };
    if (!pingData.ok || !pingData.authRequired) return { status: 'ok' };
    if (!token) return { status: 'needs_auth' };

    const healthRes = await fetch(`${httpBase}/api/health`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (healthRes.status === 401) return { status: 'unauthorized' };
    return { status: 'ok' };
  } catch {
    return { status: 'unreachable' };
  }
}

export async function pairProfileRequest(
  target: ServerProfile,
  code: string,
  deviceName: string
): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  const cleanCode = code.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    return { ok: false, error: 'Ingresa un código válido de 6 dígitos' };
  }
  const baseUrl = buildHttpBaseUrl(resolveProfileAddress(target));
  try {
    const res = await fetch(`${baseUrl}/api/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: cleanCode, deviceName }),
    });
    const data = (await res.json()) as { ok?: boolean; token?: string; error?: string };
    if (!res.ok || !data.ok || !data.token) {
      return { ok: false, error: data.error || 'No se pudo vincular el dispositivo' };
    }
    return { ok: true, token: data.token };
  } catch {
    return { ok: false, error: 'No se pudo contactar el PC para vincular. Revisa la IP/red.' };
  }
}

export async function sendRelayWolRequest(
  relayUrl: string,
  relayToken: string,
  macAddress: string
): Promise<{ sent: boolean; hasRelay: boolean; error: string }> {
  const relayBase = buildWolRelayBaseUrl(relayUrl);
  const cleanToken = relayToken.trim();
  if (!relayBase || !cleanToken) {
    return { sent: false, hasRelay: Boolean(relayBase), error: '' };
  }
  try {
    const res = await fetch(`${relayBase}/api/wol`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanToken}`,
      },
      body: JSON.stringify({ mac: macAddress }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (res.ok && data.ok) return { sent: true, hasRelay: true, error: '' };
    return { sent: false, hasRelay: true, error: data.error || `HTTP ${res.status}` };
  } catch {
    return { sent: false, hasRelay: true, error: 'sin conexión al puente Proxmox' };
  }
}
