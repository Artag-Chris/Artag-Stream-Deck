import type {
  PersonalSocialGrowthItem,
  PersonalSocialIdea,
  PersonalSocialProfile,
  PersonalSocialSignal,
} from '@artag/contracts';
import { AtiendeAuthClient, safeErrorMessage } from './AtiendeAuthClient.js';
import type { LocalPersonalConfigStore } from './LocalPersonalConfigStore.js';

export interface SocialHubPort {
  fetchProfiles(): Promise<PersonalSocialProfile[]>;
  fetchGrowth(profileId: string): Promise<PersonalSocialGrowthItem[]>;
  fetchIdeas(profileId?: string): Promise<PersonalSocialIdea[]>;
  fetchSignals(profileId?: string): Promise<PersonalSocialSignal[]>;
  runProfileCycle(profileId: string): Promise<{ ok: boolean; error?: string }>;
  requestIdeaDraft(ideaId: string): Promise<{ ok: boolean; error?: string }>;
  updateIdeaStatus(ideaId: string, status: string): Promise<{ ok: boolean; error?: string }>;
  markIdeaPublished(ideaId: string, url?: string): Promise<{ ok: boolean; error?: string }>;
  addInspiration(
    profileId: string,
    text: string,
    url?: string
  ): Promise<{ ok: boolean; error?: string }>;
}

export class SocialHarnessClient implements SocialHubPort {
  private readonly auth: AtiendeAuthClient;

  constructor(private readonly store: LocalPersonalConfigStore) {
    this.auth = new AtiendeAuthClient(store);
  }

  private get baseUrl(): string {
    return this.store.getData().socialHarnessUrl;
  }

  async fetchProfiles(): Promise<PersonalSocialProfile[]> {
    const res = await this.auth.authorizedFetch(`${this.baseUrl}/profiles`);
    if (!res.ok) {
      throw new Error(await safeErrorMessage(res, `Error cargando perfiles (${res.status})`));
    }
    const body = (await res.json()) as Array<{
      id: string;
      name?: string;
      niche?: string | null;
    }>;
    const rows = Array.isArray(body) ? body : [];
    return rows.map((p) => ({
      id: p.id,
      name: p.name || 'Perfil',
      niche: p.niche || '',
    }));
  }

  async fetchGrowth(profileId: string): Promise<PersonalSocialGrowthItem[]> {
    if (!profileId) return [];
    const res = await this.auth.authorizedFetch(
      `${this.baseUrl}/profiles/${encodeURIComponent(profileId)}/growth`
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      accounts?: Array<{
        accountId?: string;
        id?: string;
        platform?: string;
        handle?: string;
        followers?: number | null;
        currentFollowers?: number | null;
        deltaFollowers?: number | null;
        growth?: number | null;
        engagementRate?: number | null;
      }>;
    };
    const accounts = Array.isArray(data.accounts) ? data.accounts : [];
    return accounts.map((a) => ({
      accountId: a.accountId || a.id || '',
      platform: a.platform || 'social',
      handle: a.handle || '',
      followers:
        typeof a.currentFollowers === 'number'
          ? a.currentFollowers
          : typeof a.followers === 'number'
            ? a.followers
            : null,
      deltaFollowers:
        typeof a.deltaFollowers === 'number'
          ? a.deltaFollowers
          : typeof a.growth === 'number'
            ? a.growth
            : null,
      engagementRate:
        typeof a.engagementRate === 'number'
          ? Math.round(a.engagementRate * 100) / 100
          : null,
    }));
  }

  async fetchIdeas(profileId?: string): Promise<PersonalSocialIdea[]> {
    const params = new URLSearchParams();
    if (profileId) params.set('profileId', profileId);
    params.set('limit', '25');
    const res = await this.auth.authorizedFetch(`${this.baseUrl}/ideas?${params.toString()}`);
    if (!res.ok) {
      throw new Error(await safeErrorMessage(res, `Error cargando ideas (${res.status})`));
    }
    const body = (await res.json()) as
      | Array<Record<string, unknown>>
      | { items?: Array<Record<string, unknown>>; data?: Array<Record<string, unknown>> };
    const rows = Array.isArray(body) ? body : body.items || body.data || [];
    return rows.map((row) => {
      const drafts = Array.isArray(row.drafts) ? (row.drafts as Array<Record<string, unknown>>) : [];
      const latestDraft = drafts[0];
      const content = latestDraft?.content as { caption?: string; hook?: string; script?: string } | undefined;
      return {
        id: String(row.id || ''),
        profileId: String(row.profileId || profileId || ''),
        title: String(row.title || 'Idea'),
        hook: String(row.hook || ''),
        platform: String(row.platform || ''),
        format: String(row.format || ''),
        status: String(row.status || 'IDEA'),
        scheduledFor: String(row.scheduledFor || row.scheduledAt || ''),
        hasDraft: drafts.length > 0,
        draftPreview: String(content?.caption || content?.script || content?.hook || ''),
      };
    });
  }

  async fetchSignals(profileId?: string): Promise<PersonalSocialSignal[]> {
    const params = new URLSearchParams();
    if (profileId) params.set('profileId', profileId);
    params.set('limit', '12');
    const res = await this.auth.authorizedFetch(`${this.baseUrl}/signals?${params.toString()}`);
    if (!res.ok) return [];
    const body = (await res.json()) as
      | Array<Record<string, unknown>>
      | { items?: Array<Record<string, unknown>>; data?: Array<Record<string, unknown>> };
    const rows = Array.isArray(body) ? body : body.items || body.data || [];
    return rows.map((row) => {
      const source = row.source as { name?: string } | undefined;
      const rawScore = row.score ?? row.relevanceScore;
      return {
        id: String(row.id || ''),
        title: String(row.title || row.summary || 'Señal'),
        sourceName: String(source?.name || ''),
        url: String(row.url || ''),
        score: typeof rawScore === 'number' ? Math.round(rawScore) : null,
      };
    });
  }

  async runProfileCycle(profileId: string): Promise<{ ok: boolean; error?: string }> {
    const res = await this.auth.authorizedFetch(
      `${this.baseUrl}/profiles/${encodeURIComponent(profileId)}/run`,
      { method: 'POST' }
    );
    if (!res.ok) return { ok: false, error: await safeErrorMessage(res, `Error (${res.status})`) };
    return { ok: true };
  }

  async requestIdeaDraft(ideaId: string): Promise<{ ok: boolean; error?: string }> {
    const res = await this.auth.authorizedFetch(
      `${this.baseUrl}/ideas/${encodeURIComponent(ideaId)}/draft`,
      { method: 'POST' }
    );
    if (!res.ok) return { ok: false, error: await safeErrorMessage(res, `Error (${res.status})`) };
    return { ok: true };
  }

  async updateIdeaStatus(ideaId: string, status: string): Promise<{ ok: boolean; error?: string }> {
    const res = await this.auth.authorizedFetch(
      `${this.baseUrl}/ideas/${encodeURIComponent(ideaId)}`,
      { method: 'PATCH', body: JSON.stringify({ status }) }
    );
    if (!res.ok) return { ok: false, error: await safeErrorMessage(res, `Error (${res.status})`) };
    return { ok: true };
  }

  async markIdeaPublished(ideaId: string, url?: string): Promise<{ ok: boolean; error?: string }> {
    const res = await this.auth.authorizedFetch(
      `${this.baseUrl}/ideas/${encodeURIComponent(ideaId)}/published`,
      { method: 'POST', body: JSON.stringify({ url: url || undefined }) }
    );
    if (!res.ok) return { ok: false, error: await safeErrorMessage(res, `Error (${res.status})`) };
    return { ok: true };
  }

  async addInspiration(
    profileId: string,
    text: string,
    url?: string
  ): Promise<{ ok: boolean; error?: string }> {
    const endpoint = url ? 'from-url' : 'from-text';
    const res = await this.auth.authorizedFetch(`${this.baseUrl}/signals/${endpoint}`, {
      method: 'POST',
      body: JSON.stringify({
        profileId,
        text: text || url || '',
        ...(url ? { url } : {}),
      }),
    });
    if (!res.ok) return { ok: false, error: await safeErrorMessage(res, `Error (${res.status})`) };
    return { ok: true };
  }
}
