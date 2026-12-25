import type { ArtagNativeBridge, ServerProfile } from './types';

export function getNativeBridge(): ArtagNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { ArtagNative?: ArtagNativeBridge };
  return w.ArtagNative ?? null;
}

export function normalizeServerAddress(address: string): string {
  const clean = address.trim().replace(/\/+$/, '');
  if (/^((\d{1,3}\.){3}\d{1,3}|localhost)$/i.test(clean)) {
    return `${clean}:3030`;
  }
  return clean;
}

export function resolveProfileAddress(profile: ServerProfile): string {
  if (profile.mode === 'remote' && profile.remoteAddress?.trim()) {
    return normalizeServerAddress(profile.remoteAddress);
  }
  return normalizeServerAddress(profile.address);
}

export function buildHttpBaseUrl(address: string): string {
  const raw = normalizeServerAddress(address);
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^wss:\/\//i.test(raw)) return raw.replace(/^wss:\/\//i, 'https://');
  if (/^ws:\/\//i.test(raw)) return raw.replace(/^ws:\/\//i, 'http://');
  const isIpOrLocal =
    /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(raw) ||
    /^localhost(:\d+)?$/i.test(raw) ||
    raw.includes(':');
  return `${isIpOrLocal ? 'http://' : 'https://'}${raw}`;
}

export function normalizeMacAddress(mac: string): string {
  const hex = mac.trim().replace(/[^0-9a-fA-F]/g, '');
  if (hex.length !== 12) return '';
  return (hex.match(/.{2}/g) || []).join(':').toUpperCase();
}

export function buildWolRelayBaseUrl(rawUrl: string): string {
  let clean = rawUrl.trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (/^((\d{1,3}\.){3}\d{1,3}|localhost)$/i.test(clean)) {
    clean = `${clean}:3031`;
  }
  if (/^https?:\/\//i.test(clean)) return clean;
  const isIpOrPort =
    /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(clean) ||
    /^localhost(:\d+)?$/i.test(clean) ||
    clean.includes(':');
  return `${isIpOrPort ? 'http://' : 'https://'}${clean}`;
}
