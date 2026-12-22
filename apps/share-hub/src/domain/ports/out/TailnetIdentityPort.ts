export interface TailnetPeer {
  id: string;
  hostname: string;
  dnsName?: string;
  os: string;
  tailscaleIp: string;
  online: boolean;
  userLogin?: string;
}

export interface TailnetWhois {
  ip: string;
  hostname?: string;
  userLogin?: string;
}

export interface TailnetIdentityPort {
  getSelfIp(): Promise<string | null>;
  getPeers(): Promise<TailnetPeer[]>;
  whois(ip: string): Promise<TailnetWhois | null>;
}
