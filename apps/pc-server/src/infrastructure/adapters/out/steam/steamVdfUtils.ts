import { execFile } from 'child_process';

export const STEAM64_BASE = 76561197960265728n;

export const IGNORED_APP_IDS = new Set([
  '7',
  '228980',
  '1070560',
  '1391110',
  '1628350',
]);

export interface CachedAppInfo {
  name: string;
  type: string;
}

export interface LocalConfigAppEntry {
  appId: string;
  lastPlayed: number;
  playtimeMin: number;
}

export function runSteamPs(script: string, timeout = 8000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
      { timeout, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(stderr || err.message));
        else resolve(stdout.trim());
      }
    );
  });
}

export function parseAcfField(content: string, key: string): string {
  const regex = new RegExp(`"${key}"\\s+"([^"]*)"`, 'i');
  const match = content.match(regex);
  return match ? match[1] : '';
}

export function parseLocalConfigApps(content: string): LocalConfigAppEntry[] {
  const appsMarker = '"apps"';
  const startIdx = content.indexOf(appsMarker);
  if (startIdx === -1) return [];

  const braceStart = content.indexOf('{', startIdx + appsMarker.length);
  if (braceStart === -1) return [];

  const entries: LocalConfigAppEntry[] = [];
  let i = braceStart + 1;
  const len = content.length;

  while (i < len) {
    while (i < len && /\s/.test(content[i])) i++;
    if (i >= len || content[i] === '}') break;

    if (content[i] !== '"') {
      i++;
      continue;
    }

    const keyEnd = content.indexOf('"', i + 1);
    if (keyEnd === -1) break;
    const key = content.slice(i + 1, keyEnd);
    i = keyEnd + 1;

    while (i < len && /\s/.test(content[i])) i++;

    if (content[i] === '{') {
      let depth = 1;
      const blockStart = i + 1;
      i++;
      while (i < len && depth > 0) {
        if (content[i] === '"') {
          i++;
          while (i < len && content[i] !== '"') {
            if (content[i] === '\\') i++;
            i++;
          }
        } else if (content[i] === '{') {
          depth++;
        } else if (content[i] === '}') {
          depth--;
        }
        i++;
      }

      const block = content.slice(blockStart, i - 1);
      if (/^\d+$/.test(key) && Number(key) >= 10 && !IGNORED_APP_IDS.has(key)) {
        const lastPlayed = Number(parseAcfField(block, 'LastPlayed') || '0');
        const playtimeMin = Number(parseAcfField(block, 'Playtime') || '0');
        if (lastPlayed > 0 || playtimeMin > 0 || block.includes('"cloud"')) {
          entries.push({ appId: key, lastPlayed, playtimeMin });
        }
      }
    } else if (content[i] === '"') {
      const valEnd = content.indexOf('"', i + 1);
      if (valEnd === -1) break;
      i = valEnd + 1;
    }
  }

  return entries;
}
