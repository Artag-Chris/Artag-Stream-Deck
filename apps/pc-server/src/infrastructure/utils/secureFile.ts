import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

export function hardenSecretFilePermissions(filePath: string): void {
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // ignore on filesystems without POSIX permissions
  }
  if (process.platform === 'win32') {
    try {
      const user = process.env.USERNAME || os.userInfo().username;
      if (user) {
        execFileSync('icacls', [filePath, '/inheritance:r', '/grant:r', `${user}:F`], {
          stdio: 'ignore',
          timeout: 3000,
        });
      }
    } catch {
      // best effort
    }
  }
}

export function writeSecretFileAtomic(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
  hardenSecretFilePermissions(filePath);
}

export function writeSecretJsonAtomic(filePath: string, data: unknown): void {
  writeSecretFileAtomic(filePath, JSON.stringify(data, null, 2));
}
