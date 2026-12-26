import type {
  PersonalOutreachDraft,
  PersonalOutreachStats,
  PersonalPublicConfig,
  PersonalVacancyItem,
} from '@artag/contracts';

export interface PersonalHubConfigInput {
  atiendeUrl?: string;
  cvHarnessUrl?: string;
  socialHarnessUrl?: string;
  docHarnessUrl?: string;
  defaultProfileId?: string;
  minScore?: number;
}

export interface PersonalHubSnapshot {
  configured: boolean;
  authenticated: boolean;
  config: PersonalPublicConfig;
  vacancies: PersonalVacancyItem[];
  outreachStats: PersonalOutreachStats;
  outreachDrafts: PersonalOutreachDraft[];
}

export interface PersonalHubPort {
  getPublicConfig(): PersonalPublicConfig;
  isConfigured(): boolean;
  isAuthenticated(): boolean;
  updateConfig(input: PersonalHubConfigInput): PersonalPublicConfig;
  login(email: string, password: string): Promise<{ ok: boolean; email?: string; error?: string }>;
  logout(): void;
  fetchVacancies(opts?: {
    minScore?: number;
    profileId?: string;
    status?: string;
    limit?: number;
  }): Promise<PersonalVacancyItem[]>;
  setVacancyStatus(
    id: string,
    status: 'APPLIED' | 'IGNORED',
    profileId?: string
  ): Promise<{ ok: boolean; error?: string }>;
  generateResume(
    id: string,
    profileId?: string
  ): Promise<{ ok: boolean; message?: string; error?: string }>;
  fetchOutreachStats(): Promise<PersonalOutreachStats>;
  fetchOutreachDrafts(status?: string): Promise<PersonalOutreachDraft[]>;
  syncOutreachFromVacancies(limit?: number): Promise<{ ok: boolean; message?: string; error?: string }>;
  approveDraft(
    id: string,
    edits?: { subject?: string; bodyText?: string }
  ): Promise<{ ok: boolean; error?: string }>;
  rejectDraft(id: string, notes?: string): Promise<{ ok: boolean; error?: string }>;
  markDraftSent(id: string): Promise<{ ok: boolean; error?: string }>;
  createFollowUp(id: string): Promise<{ ok: boolean; error?: string }>;
  findCompanyEmail(companyId: string): Promise<{ ok: boolean; email?: string; error?: string }>;
}
