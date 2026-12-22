import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  TailnetIdentityPort,
  TailnetPeer,
  TailnetWhois,
} from '../../../domain/ports/out/TailnetIdentityPort.js';

const execFileAsync = promisify(execFile);

interface TailscaleStatusJson {
  Self?: {
    ID?: string;
    HostName?: string;
    DNSName?: string;
    OS?: string;
    TailscaleIPs?: string[];
    UserID?: number;
  };
  Peer?: Record<
    string,
    {
      ID?: string;
      HostName?: string;
      DNSName?: string;
      OS?: string;
      TailscaleIPs?: string[];
      Online?: boolean;
      UserID?: number;
    }
  >;
  User?: Record<string, { LoginName?: string }>;
}

interface TailscaleWhoisJson {
  Node?: { ComputedName?: string; Name?: string };
  UserProfile?: { LoginName?: string };
}

export class TailscaleCliIdentityAdapter implements TailnetIdentityPort {
  private cachedSelfIp: string | null = null;
  private cachedSelfIpAt = 0;
  private cachedPeers: TailnetPeer[] = [];
  private cachedPeersAt = 0;

  async getSelfIp(): Promise<string | null> {
    const now = Date.now();
    if (this.cachedSelfIp && now - this.cachedSelfIpAt < 30_000) {
      return this.cachedSelfIp;
    }
    try {
      const { stdout } = await execFileAsync('tailscale', ['ip', '-4'], { timeout: 2500 });
      const line = stdout.split(/\r?\n/).find((l) => l.trim().startsWith('100.'));
      this.cachedSelfIp = line ? line.trim() : null;
      this.cachedSelfIpAt = now;
      return this.cachedSelfIp;
    } catch {
      return this.cachedSelfIp;
    }
  }

  async getPeers(): Promise<TailnetPeer[]> {
    const now = Date.now();
    if (this.cachedPeers.length > 0 && now - this.cachedPeersAt < 10_000) {
      return this.cachedPeers;
    }
    try {
      const { stdout } = await execFileAsync('tailscale', ['status', '--json'], { timeout: 2500 });
      const parsed = JSON.parse(stdout) as TailscaleStatusJson;
      const users = parsed.User ?? {};
      const peers: TailnetPeer[] = [];

      if (parsed.Self?.TailscaleIPs?.length) {
        const ip = pickIpv4(parsed.Self.TailscaleIPs);
        if (ip) {
          peers.push({
            id: parsed.Self.ID ?? 'self',
            hostname: parsed.Self.HostName ?? 'hub',
            dnsName: parsed.Self.DNSName,
            os: parsed.Self.OS ?? 'linux',
            tailscaleIp: ip,
            online: true,
            userLogin: parsed.Self.UserID ? users[String(parsed.Self.UserID)]?.LoginName : undefined,
          });
        }
      }

      for (const p of Object.values(parsed.Peer ?? {})) {
        const ip = pickIpv4(p.TailscaleIPs ?? []);
        if (!ip) continue;
        peers.push({
          id: p.ID ?? ip,
          hostname: p.HostName ?? ip,
          dnsName: p.DNSName,
          os: p.OS ?? 'unknown',
          tailscaleIp: ip,
          online: Boolean(p.Online),
          userLogin: p.UserID ? users[String(p.UserID)]?.LoginName : undefined,
        });
      }

      this.cachedPeers = peers;
      this.cachedPeersAt = now;
      return peers;
    } catch {
      return this.cachedPeers;
    }
  }

  async whois(ip: string): Promise<TailnetWhois | null> {
    try {
      const cleanIp = ip.replace(/^::ffff:/, '').trim();
      const { stdout } = await execFileAsync('tailscale', ['whois', '--json', cleanIp], {
        timeout: 4000,
      });
      const parsed = JSON.parse(stdout) as TailscaleWhoisJson;
      return {
        ip: cleanIp,
        hostname: parsed.Node?.ComputedName ?? parsed.Node?.Name,
        userLogin: parsed.UserProfile?.LoginName,
      };
    } catch {
      return null;
    }
  }
}

function pickIpv4(ips: string[]): string | null {
  return ips.find((ip) => /^\d+\.\d+\.\d+\.\d+$/.test(ip)) ?? null;
}
