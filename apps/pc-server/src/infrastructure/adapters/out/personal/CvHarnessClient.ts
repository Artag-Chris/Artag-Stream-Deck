import type {
  PersonalOutreachDraft,
  PersonalOutreachStats,
  PersonalPublicConfig,
  PersonalVacancyItem,
} from '@artag/contracts';
import type {
  PersonalHubConfigInput,
  PersonalHubPort,
} from '../../../../domain/ports/out/PersonalHubPort.js';
import { AtiendeAuthClient, safeErrorMessage } from './AtiendeAuthClient.js';
import { LocalPersonalConfigStore } from './LocalPersonalConfigStore.js';

interface RawVacancyRow {
  id: string;
  title?: string;
  company?: string;
  url?: string;
  status?: string;
  location?: string | null;
  modality?: string | null;
  modalityCanonical?: string[] | null;
  seniority?: string | null;
  seniorityCanonical?: string | null;
  bestScore?: number | null;
  score?: number | null;
  verdict?: string | null;
  matches?: Array<{ score?: number; verdict?: string; profileId?: string }>;
  drafts?: Array<{ id: string }>;
  source?: { name?: string };
}

interface RawOutreachDraft {
  id: string;
  companyId?: string;
  subject?: string;
  bodyText?: string;
  language?: string;
  approvalStatus?: string;
  updatedAt?: string;
  company?: {
    id?: string;
    domain?: string;
    companyName?: string;
    segment?: string;
    language?: string;
    fitScore?: number | null;
    contactEmail?: string | null;
  };
}

function mapVacancy(row: RawVacancyRow, preferredProfileId: string): PersonalVacancyItem {
  const matches = Array.isArray(row.matches) ? row.matches : [];
  const profileMatch = preferredProfileId
    ? matches.find((m) => m.profileId === preferredProfileId)
    : undefined;
  const bestMatch =
    profileMatch ??
    matches.reduce<{ score?: number; verdict?: string; profileId?: string } | undefined>(
      (best, cur) => ((cur.score ?? -1) > (best?.score ?? -1) ? cur : best),
      undefined
    );

  const modalityText = Array.isArray(row.modalityCanonical) && row.modalityCanonical.length > 0
    ? row.modalityCanonical.join('/')
    : row.modality || '';

  return {
    id: row.id,
    title: row.title || 'Sin título',
    company: row.company || 'Empresa',
    url: row.url || '',
    status: row.status || 'NORMALIZED',
    location: row.location || '',
    modality: modalityText,
    seniority: row.seniorityCanonical || row.seniority || '',
    bestScore: typeof row.bestScore === 'number'
      ? Math.round(row.bestScore)
      : typeof row.score === 'number'
        ? Math.round(row.score)
        : typeof bestMatch?.score === 'number'
          ? Math.round(bestMatch.score)
          : null,
    verdict: row.verdict || bestMatch?.verdict || '',
    sourceName: row.source?.name || '',
    hasDraft: Array.isArray(row.drafts) && row.drafts.length > 0,
    profileId: bestMatch?.profileId || preferredProfileId || '',
  };
}

function mapDraft(row: RawOutreachDraft): PersonalOutreachDraft {
  return {
    id: row.id,
    companyId: row.companyId || row.company?.id || '',
    companyName: row.company?.companyName || row.company?.domain || 'Empresa',
    domain: row.company?.domain || '',
    segment: row.company?.segment || '',
    language: row.language || row.company?.language || '',
    fitScore: typeof row.company?.fitScore === 'number' ? Math.round(row.company.fitScore) : null,
    contactEmail: row.company?.contactEmail || '',
    subject: row.subject || '',
    bodyText: row.bodyText || '',
    approvalStatus: row.approvalStatus || 'pending_review',
    updatedAt: row.updatedAt || '',
  };
}

export class CvHarnessClient implements PersonalHubPort {
  private readonly store: LocalPersonalConfigStore;
  private readonly auth: AtiendeAuthClient;

  constructor(store?: LocalPersonalConfigStore) {
    this.store = store || new LocalPersonalConfigStore();
    this.auth = new AtiendeAuthClient(this.store);
  }

  getPublicConfig(): PersonalPublicConfig {
    return this.store.getPublicConfig();
  }

  isConfigured(): boolean {
    const cfg = this.store.getData();
    return Boolean(cfg.atiendeUrl && cfg.cvHarnessUrl);
  }

  isAuthenticated(): boolean {
    const cfg = this.store.getData();
    return Boolean(cfg.accessToken || cfg.refreshToken);
  }

  updateConfig(input: PersonalHubConfigInput): PersonalPublicConfig {
    return this.store.updateConfig(input);
  }

  login(email: string, password: string): Promise<{ ok: boolean; email?: string; error?: string }> {
    return this.auth.login(email, password);
  }

  logout(): void {
    this.auth.logout();
  }

  private get baseUrl(): string {
    return this.store.getData().cvHarnessUrl;
  }

  async fetchVacancies(opts: {
    minScore?: number;
    profileId?: string;
    status?: string;
    limit?: number;
  } = {}): Promise<PersonalVacancyItem[]> {
    const cfg = this.store.getData();
    const params = new URLSearchParams();
    const minScore = opts.minScore ?? cfg.minScore;
    if (minScore > 0) params.set('minScore', String(minScore));
    const profileId = opts.profileId ?? cfg.defaultProfileId;
    if (profileId) params.set('profileId', profileId);
    if (opts.status && opts.status !== 'ALL') params.set('status', opts.status);
    params.set('limit', String(Math.min(opts.limit ?? 40, 100)));

    const res = await this.auth.authorizedFetch(`${this.baseUrl}/vacancies?${params.toString()}`);
    if (!res.ok) {
      throw new Error(await safeErrorMessage(res, `Error cargando vacantes (${res.status})`));
    }
    const body = (await res.json()) as RawVacancyRow[] | { items?: RawVacancyRow[]; data?: RawVacancyRow[] };
    const rows = Array.isArray(body) ? body : body.items || body.data || [];
    return rows.map((row) => mapVacancy(row, profileId));
  }

  async setVacancyStatus(
    id: string,
    status: 'APPLIED' | 'IGNORED',
    profileId?: string
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await this.auth.authorizedFetch(`${this.baseUrl}/vacancies/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status, profileId: profileId || undefined }),
    });
    if (!res.ok) return { ok: false, error: await safeErrorMessage(res, `Error (${res.status})`) };
    return { ok: true };
  }

  async generateResume(
    id: string,
    profileId?: string
  ): Promise<{ ok: boolean; message?: string; error?: string }> {
    const qs = profileId ? `?profileId=${encodeURIComponent(profileId)}` : '';
    const res = await this.auth.authorizedFetch(
      `${this.baseUrl}/vacancies/${encodeURIComponent(id)}/generate-resume${qs}`,
      { method: 'POST' }
    );
    if (!res.ok) return { ok: false, error: await safeErrorMessage(res, `Error (${res.status})`) };
    return { ok: true, message: 'Generación de HV encolada en cv-harness' };
  }

  async fetchOutreachStats(): Promise<PersonalOutreachStats> {
    const res = await this.auth.authorizedFetch(`${this.baseUrl}/outreach/stats`);
    if (!res.ok) {
      throw new Error(await safeErrorMessage(res, `Error cargando stats (${res.status})`));
    }
    const data = (await res.json()) as {
      totalCompanies?: number;
      sentToday?: number;
      draftsByStatus?: Record<string, number>;
      companies?: { total?: number };
    };
    const byStatus = data.draftsByStatus || {};
    return {
      totalCompanies: data.totalCompanies ?? data.companies?.total ?? 0,
      sentToday: data.sentToday ?? 0,
      pendingReview: byStatus.pending_review ?? 0,
      approved: byStatus.approved ?? 0,
      sent: byStatus.sent ?? 0,
      rejected: byStatus.rejected ?? 0,
    };
  }

  async fetchOutreachDrafts(status?: string): Promise<PersonalOutreachDraft[]> {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    const res = await this.auth.authorizedFetch(`${this.baseUrl}/outreach/drafts${qs}`);
    if (!res.ok) {
      throw new Error(await safeErrorMessage(res, `Error cargando borradores (${res.status})`));
    }
    const body = (await res.json()) as RawOutreachDraft[];
    return Array.isArray(body) ? body.map(mapDraft) : [];
  }

  async syncOutreachFromVacancies(
    limit = 5
  ): Promise<{ ok: boolean; message?: string; error?: string }> {
    const res = await this.auth.authorizedFetch(`${this.baseUrl}/outreach/sync-from-vacancies`, {
      method: 'POST',
      body: JSON.stringify({ limit }),
    });
    if (!res.ok) return { ok: false, error: await safeErrorMessage(res, `Error (${res.status})`) };
    return { ok: true, message: 'Sincronización de vacantes a Outreach iniciada' };
  }

  async approveDraft(
    id: string,
    edits?: { subject?: string; bodyText?: string }
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await this.auth.authorizedFetch(
      `${this.baseUrl}/outreach/drafts/${encodeURIComponent(id)}/approve`,
      { method: 'POST', body: JSON.stringify(edits ?? {}) }
    );
    if (!res.ok) return { ok: false, error: await safeErrorMessage(res, `Error (${res.status})`) };
    return { ok: true };
  }

  async rejectDraft(id: string, notes?: string): Promise<{ ok: boolean; error?: string }> {
    const res = await this.auth.authorizedFetch(
      `${this.baseUrl}/outreach/drafts/${encodeURIComponent(id)}/reject`,
      { method: 'POST', body: JSON.stringify({ notes: notes || undefined }) }
    );
    if (!res.ok) return { ok: false, error: await safeErrorMessage(res, `Error (${res.status})`) };
    return { ok: true };
  }

  async markDraftSent(id: string): Promise<{ ok: boolean; error?: string }> {
    const res = await this.auth.authorizedFetch(
      `${this.baseUrl}/outreach/drafts/${encodeURIComponent(id)}/mark-sent`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) return { ok: false, error: await safeErrorMessage(res, `Error (${res.status})`) };
    return { ok: true };
  }

  async createFollowUp(id: string): Promise<{ ok: boolean; error?: string }> {
    const res = await this.auth.authorizedFetch(
      `${this.baseUrl}/outreach/drafts/${encodeURIComponent(id)}/follow-up`,
      { method: 'POST' }
    );
    if (!res.ok) return { ok: false, error: await safeErrorMessage(res, `Error (${res.status})`) };
    return { ok: true };
  }

  async findCompanyEmail(
    companyId: string
  ): Promise<{ ok: boolean; email?: string; error?: string }> {
    const res = await this.auth.authorizedFetch(
      `${this.baseUrl}/outreach/companies/${encodeURIComponent(companyId)}/find-email`,
      { method: 'POST' }
    );
    if (!res.ok) return { ok: false, error: await safeErrorMessage(res, `Error (${res.status})`) };
    const data = (await res.json()) as { email?: string; contactEmail?: string };
    return { ok: true, email: data.email || data.contactEmail || '' };
  }
}
