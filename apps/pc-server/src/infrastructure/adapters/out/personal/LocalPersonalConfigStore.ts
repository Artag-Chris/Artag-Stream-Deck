import fs from 'fs';
import path from 'path';
import type { PersonalPublicConfig } from '@artag/contracts';
import type { PersonalHubConfigInput } from '../../../../domain/ports/out/PersonalHubPort.js';
import { writeSecretJsonAtomic } from '../../../utils/secureFile.js';

export interface StoredPersonalConfig {
  atiendeUrl: string;
  cvHarnessUrl: string;
  socialHarnessUrl: string;
  docHarnessUrl: string;
  defaultProfileId: string;
  minScore: number;
  email: string;
  accessToken: string;
  refreshToken: string;
}

const DEFAULT_CONFIG: StoredPersonalConfig = {
  atiendeUrl: 'https://atiende.lumenxlabs.com.co',
  cvHarnessUrl: 'https://cv-harness.artagdev.com.co/api',
  socialHarnessUrl: 'https://social-harness.lumenxlabs.com.co/api',
  docHarnessUrl: 'https://doc-harness.lumenxlabs.com.co/api',
  defaultProfileId: '',
  minScore: 65,
  email: '',
  accessToken: '',
  refreshToken: '',
};

function sanitizeBaseUrl(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
    return trimmed;
  } catch {
    return fallback;
  }
}

export class LocalPersonalConfigStore {
  private readonly filePath: string;
  private data: StoredPersonalConfig;

  constructor(filePath?: string) {
    const appData = process.env.APPDATA || process.cwd();
    this.filePath = filePath || path.join(appData, 'ArtagStreamDeck', 'personal-hub.json');
    this.data = this.load();
  }

  private load(): StoredPersonalConfig {
    try {
      if (!fs.existsSync(this.filePath)) return { ...DEFAULT_CONFIG };
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<StoredPersonalConfig>;
      return {
        atiendeUrl: sanitizeBaseUrl(raw.atiendeUrl, DEFAULT_CONFIG.atiendeUrl),
        cvHarnessUrl: sanitizeBaseUrl(raw.cvHarnessUrl, DEFAULT_CONFIG.cvHarnessUrl),
        socialHarnessUrl: sanitizeBaseUrl(raw.socialHarnessUrl, DEFAULT_CONFIG.socialHarnessUrl),
        docHarnessUrl: sanitizeBaseUrl(raw.docHarnessUrl, DEFAULT_CONFIG.docHarnessUrl),
        defaultProfileId: typeof raw.defaultProfileId === 'string' ? raw.defaultProfileId.trim() : '',
        minScore:
          typeof raw.minScore === 'number' && Number.isFinite(raw.minScore)
            ? Math.max(0, Math.min(100, Math.round(raw.minScore)))
            : DEFAULT_CONFIG.minScore,
        email: typeof raw.email === 'string' ? raw.email.trim() : '',
        accessToken: typeof raw.accessToken === 'string' ? raw.accessToken : '',
        refreshToken: typeof raw.refreshToken === 'string' ? raw.refreshToken : '',
      };
    } catch {
      return { ...DEFAULT_CONFIG };
    }
  }

  private save(): void {
    writeSecretJsonAtomic(this.filePath, this.data);
  }

  getData(): StoredPersonalConfig {
    return { ...this.data };
  }

  getPublicConfig(): PersonalPublicConfig {
    return {
      atiendeUrl: this.data.atiendeUrl,
      cvHarnessUrl: this.data.cvHarnessUrl,
      socialHarnessUrl: this.data.socialHarnessUrl,
      docHarnessUrl: this.data.docHarnessUrl,
      defaultProfileId: this.data.defaultProfileId,
      minScore: this.data.minScore,
      email: this.data.email,
      authenticated: Boolean(this.data.accessToken || this.data.refreshToken),
    };
  }

  updateConfig(input: PersonalHubConfigInput): PersonalPublicConfig {
    this.data = {
      ...this.data,
      atiendeUrl: sanitizeBaseUrl(input.atiendeUrl, this.data.atiendeUrl),
      cvHarnessUrl: sanitizeBaseUrl(input.cvHarnessUrl, this.data.cvHarnessUrl),
      socialHarnessUrl: sanitizeBaseUrl(input.socialHarnessUrl, this.data.socialHarnessUrl),
      docHarnessUrl: sanitizeBaseUrl(input.docHarnessUrl, this.data.docHarnessUrl),
      defaultProfileId:
        typeof input.defaultProfileId === 'string'
          ? input.defaultProfileId.trim()
          : this.data.defaultProfileId,
      minScore:
        typeof input.minScore === 'number' && Number.isFinite(input.minScore)
          ? Math.max(0, Math.min(100, Math.round(input.minScore)))
          : this.data.minScore,
    };
    this.save();
    return this.getPublicConfig();
  }

  setTokens(email: string, accessToken: string, refreshToken: string): void {
    this.data = {
      ...this.data,
      email: email.trim(),
      accessToken,
      refreshToken,
    };
    this.save();
  }

  clearTokens(): void {
    this.data = {
      ...this.data,
      accessToken: '',
      refreshToken: '',
    };
    this.save();
  }
}
