import fs from 'fs';
import path from 'path';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.azure.com',
]);

export function isLoopbackHostname(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase();
  if (LOOPBACK_HOSTS.has(clean)) return true;
  return clean.startsWith('127.');
}

export function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return isLoopbackHostname(parsed.hostname);
  } catch {
    return false;
  }
}

export function isBlockedMetadataHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase();
  if (BLOCKED_METADATA_HOSTS.has(clean)) return true;
  return clean.startsWith('169.254.');
}

export function validateExternalHttpUrl(
  rawUrl: string,
  options: { requireHttps?: boolean; allowCredentials?: boolean } = {}
): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!options.allowCredentials && (parsed.username || parsed.password)) return null;
    if (isBlockedMetadataHost(parsed.hostname)) return null;
    if (options.requireHttps && parsed.protocol !== 'https:' && !isLoopbackHostname(parsed.hostname)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function validateLoopbackAddress(address: string): boolean {
  const clean = address.trim();
  if (!clean) return false;
  const candidate = clean.includes('://') ? clean : `http://${clean}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return isLoopbackHostname(parsed.hostname);
  } catch {
    return false;
  }
}

export function isSafeLocalExecutablePath(filePath: string): string | null {
  if (!filePath || typeof filePath !== 'string') return null;
  const trimmed = filePath.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) return null;
  if (!path.isAbsolute(trimmed)) return null;

  let resolved: string;
  try {
    resolved = fs.realpathSync(trimmed);
  } catch {
    return null;
  }

  if (resolved.startsWith('\\\\') || resolved.startsWith('//')) return null;
  const lower = resolved.toLowerCase();
  if (process.platform === 'win32' && !lower.endsWith('.exe')) return null;

  const tempDirs = [
    process.env.TEMP,
    process.env.TMP,
    path.join(process.env.LOCALAPPDATA || '', 'Temp'),
  ]
    .filter((d): d is string => Boolean(d && d.trim()))
    .map((d) => path.resolve(d).toLowerCase() + path.sep);

  for (const tempDir of tempDirs) {
    if (lower.startsWith(tempDir)) return null;
  }

  try {
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return null;
  } catch {
    return null;
  }

  return resolved;
}
