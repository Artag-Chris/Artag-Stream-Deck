import fs from 'node:fs';
import type { WolRelayPort } from '../../../domain/ports/out/WolRelayPort.js';

export class HttpWolRelayAdapter implements WolRelayPort {
  private readonly baseUrl: string;
  private readonly tokenFile: string;

  constructor(baseUrl = 'http://127.0.0.1:3031', tokenFile = '/opt/artag-wol-relay/token.txt') {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.tokenFile = tokenFile;
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/api/ping`, {
        signal: AbortSignal.timeout(2500),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async wake(mac: string): Promise<{ ok: boolean; error?: string }> {
    const token = this.readToken();
    if (!token) {
      return { ok: false, error: 'Token de artag-wol-relay no disponible' };
    }
    try {
      const res = await fetch(`${this.baseUrl}/api/wol`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ mac }),
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) {
        return { ok: false, error: `WoL HTTP ${res.status}` };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  private readToken(): string | null {
    try {
      const val = fs.readFileSync(this.tokenFile, 'utf8').trim();
      return val || null;
    } catch {
      return null;
    }
  }
}
