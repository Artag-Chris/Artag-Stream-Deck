import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INITIAL_PERSONAL_STATE } from '@artag/contracts';
import { PersonalModule } from '../src/application/modules/personal/PersonalModule.js';
import type { PersonalHubPort } from '../src/domain/ports/out/PersonalHubPort.js';
import type { SocialHubPort } from '../src/infrastructure/adapters/out/personal/SocialHarnessClient.js';
import { requiredRoleForAction } from '../src/infrastructure/utils/authPolicy.js';

function makeMockHub() {
  let authed = false;
  const calls: string[] = [];
  const config = { ...INITIAL_PERSONAL_STATE.config };

  const hub: PersonalHubPort = {
    getPublicConfig: () => ({ ...config, authenticated: authed }),
    isConfigured: () => Boolean(config.atiendeUrl && config.cvHarnessUrl),
    isAuthenticated: () => authed,
    updateConfig: (input) => {
      calls.push('configure');
      Object.assign(config, input);
      return { ...config, authenticated: authed };
    },
    login: async (email) => {
      calls.push('login');
      authed = true;
      config.email = email;
      return { ok: true, email };
    },
    logout: () => {
      calls.push('logout');
      authed = false;
    },
    fetchVacancies: async () => [
      {
        id: 'v1',
        title: 'AI Engineer',
        company: 'Acme',
        url: 'https://example.com/job/1',
        status: 'MATCHED',
        location: 'Remoto',
        modality: 'REMOTE',
        seniority: 'SEMI_SENIOR',
        bestScore: 86,
        verdict: 'GOOD_FIT',
        sourceName: 'Jooble',
        hasDraft: false,
        profileId: 'p1',
      },
    ],
    setVacancyStatus: async (id, status) => {
      calls.push(`vacancy:${id}:${status}`);
      return { ok: true };
    },
    generateResume: async (id) => {
      calls.push(`resume:${id}`);
      return { ok: true, message: 'Encolado' };
    },
    fetchOutreachStats: async () => ({
      totalCompanies: 12,
      sentToday: 1,
      pendingReview: 2,
      approved: 1,
      sent: 4,
      rejected: 0,
    }),
    fetchOutreachDrafts: async () => [
      {
        id: 'd1',
        companyId: 'c1',
        companyName: 'Beta Labs',
        domain: 'betalabs.io',
        segment: 'global',
        language: 'en',
        fitScore: 82,
        contactEmail: 'jobs@betalabs.io',
        subject: 'AI Engineer inquiry',
        bodyText: 'Hi team...',
        approvalStatus: 'pending_review',
        updatedAt: '2026-12-26T00:00:00Z',
      },
    ],
    syncOutreachFromVacancies: async () => {
      calls.push('sync_outreach');
      return { ok: true, message: 'Sincronizado' };
    },
    approveDraft: async (id) => {
      calls.push(`approve:${id}`);
      return { ok: true };
    },
    rejectDraft: async (id) => {
      calls.push(`reject:${id}`);
      return { ok: true };
    },
    markDraftSent: async (id) => {
      calls.push(`sent:${id}`);
      return { ok: true };
    },
    createFollowUp: async (id) => {
      calls.push(`followup:${id}`);
      return { ok: true };
    },
    findCompanyEmail: async (companyId) => {
      calls.push(`find_email:${companyId}`);
      return { ok: true, email: 'hr@betalabs.io' };
    },
  };

  return { hub, calls };
}

test('PersonalModule keeps data empty when unauthenticated and loads on login', async () => {
  const { hub, calls } = makeMockHub();
  const mod = new PersonalModule(hub);

  const openRes = await mod.onOpen();
  assert.equal(openRes.ok, true);
  assert.equal(mod.getState().authenticated, false);
  assert.equal(mod.getState().vacancies.length, 0);

  const loginRes = await mod.executeAction('login', {
    email: 'chris@example.com',
    password: 'secret',
  });
  assert.equal(loginRes.ok, true);
  assert.equal(mod.getState().authenticated, true);
  assert.equal(mod.getState().vacancies.length, 1);
  assert.equal(mod.getState().outreachStats.pendingReview, 2);
  assert.equal(mod.getState().outreachDrafts.length, 1);
  assert.deepEqual(calls, ['login']);
});

test('PersonalModule routes vacancy and outreach actions safely', async () => {
  const { hub, calls } = makeMockHub();
  const mod = new PersonalModule(hub);
  await mod.executeAction('login', { email: 'chris@example.com', password: 'secret' });

  const applied = await mod.executeAction('set_vacancy_status', {
    id: 'v1',
    status: 'APPLIED',
    profileId: 'p1',
  });
  assert.equal(applied.ok, true);

  const badStatus = await mod.executeAction('set_vacancy_status', {
    id: 'v1',
    status: 'INVALID',
  });
  assert.equal(badStatus.ok, false);

  assert.equal((await mod.executeAction('approve_draft', { id: 'd1' })).ok, true);
  assert.equal((await mod.executeAction('mark_draft_sent', { id: 'd1' })).ok, true);
  assert.equal((await mod.executeAction('find_company_email', { companyId: 'c1' })).ok, true);
  assert.ok(calls.includes('vacancy:v1:APPLIED'));
  assert.ok(calls.includes('approve:d1'));
  assert.ok(calls.includes('sent:d1'));
  assert.ok(calls.includes('find_email:c1'));
});

test('PersonalModule loads and executes social-harness actions', async () => {
  const { hub, calls } = makeMockHub();
  const social: SocialHubPort = {
    fetchProfiles: async () => [{ id: 'sp1', name: 'Artag Tech', niche: 'AI' }],
    fetchGrowth: async () => [
      { accountId: 'a1', platform: 'youtube', handle: '@artag', followers: 1200, deltaFollowers: 45, engagementRate: 4.2 },
    ],
    fetchIdeas: async () => [
      {
        id: 'i1',
        profileId: 'sp1',
        title: 'AI Agents in 60s',
        hook: 'Stop polling APIs',
        platform: 'tiktok',
        format: 'short',
        status: 'READY',
        scheduledFor: '',
        hasDraft: true,
        draftPreview: 'Hook + CTA',
      },
    ],
    fetchSignals: async () => [
      { id: 's1', title: 'New LLM release', sourceName: 'YouTube', url: 'https://youtube.com', score: 91 },
    ],
    runProfileCycle: async (id) => {
      calls.push(`social_run:${id}`);
      return { ok: true };
    },
    requestIdeaDraft: async (id) => {
      calls.push(`social_draft:${id}`);
      return { ok: true };
    },
    updateIdeaStatus: async (id, status) => {
      calls.push(`social_status:${id}:${status}`);
      return { ok: true };
    },
    markIdeaPublished: async (id) => {
      calls.push(`social_pub:${id}`);
      return { ok: true };
    },
    addInspiration: async (profileId, text) => {
      calls.push(`social_insp:${profileId}:${text}`);
      return { ok: true };
    },
  };

  const mod = new PersonalModule(hub, social);
  await mod.executeAction('login', { email: 'chris@example.com', password: 'secret' });
  const ref = await mod.executeAction('social_refresh');
  assert.equal(ref.ok, true);
  assert.equal(mod.getState().social.activeProfileId, 'sp1');
  assert.equal(mod.getState().social.growth[0]?.followers, 1200);
  assert.equal(mod.getState().social.ideas.length, 1);
  assert.equal(mod.getState().social.signals.length, 1);

  assert.equal((await mod.executeAction('social_run_cycle')).ok, true);
  assert.equal((await mod.executeAction('social_request_draft', { ideaId: 'i1' })).ok, true);
  assert.equal((await mod.executeAction('social_add_inspiration', { text: 'Video idea' })).ok, true);
  assert.ok(calls.includes('social_run:sp1'));
  assert.ok(calls.includes('social_draft:i1'));
  assert.ok(calls.includes('social_insp:sp1:Video idea'));
});

test('authPolicy protects personal module credentials as admin and denies viewer', () => {
  assert.equal(requiredRoleForAction('personal', 'login'), 'admin');
  assert.equal(requiredRoleForAction('personal', 'configure'), 'admin');
  assert.equal(requiredRoleForAction('personal', 'logout'), 'admin');
  assert.equal(requiredRoleForAction('personal', 'refresh'), 'control');
  assert.equal(requiredRoleForAction('personal', 'approve_draft'), 'control');
});
