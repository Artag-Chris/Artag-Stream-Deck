export type PersonalTab = 'vacancies' | 'outreach' | 'social' | 'config';

export type PersonalActionType =
  | 'refresh'
  | 'configure'
  | 'login'
  | 'logout'
  | 'set_vacancy_status'
  | 'generate_resume'
  | 'sync_outreach'
  | 'approve_draft'
  | 'reject_draft'
  | 'mark_draft_sent'
  | 'create_follow_up'
  | 'find_company_email'
  | 'social_refresh'
  | 'social_select_profile'
  | 'social_run_cycle'
  | 'social_request_draft'
  | 'social_mark_published'
  | 'social_update_idea_status'
  | 'social_add_inspiration';

export interface PersonalPublicConfig {
  atiendeUrl: string;
  cvHarnessUrl: string;
  socialHarnessUrl: string;
  docHarnessUrl: string;
  defaultProfileId: string;
  minScore: number;
  email: string;
  authenticated: boolean;
}

export interface PersonalVacancyItem {
  id: string;
  title: string;
  company: string;
  url: string;
  status: string;
  location: string;
  modality: string;
  seniority: string;
  bestScore: number | null;
  verdict: string;
  sourceName: string;
  hasDraft: boolean;
  profileId: string;
}

export interface PersonalOutreachStats {
  totalCompanies: number;
  sentToday: number;
  pendingReview: number;
  approved: number;
  sent: number;
  rejected: number;
}

export interface PersonalOutreachDraft {
  id: string;
  companyId: string;
  companyName: string;
  domain: string;
  segment: string;
  language: string;
  fitScore: number | null;
  contactEmail: string;
  subject: string;
  bodyText: string;
  approvalStatus: 'pending_review' | 'approved' | 'rejected' | 'sent' | string;
  updatedAt: string;
}

export interface PersonalSocialProfile {
  id: string;
  name: string;
  niche: string;
}

export interface PersonalSocialGrowthItem {
  accountId: string;
  platform: string;
  handle: string;
  followers: number | null;
  deltaFollowers: number | null;
  engagementRate: number | null;
}

export interface PersonalSocialIdea {
  id: string;
  profileId: string;
  title: string;
  hook: string;
  platform: string;
  format: string;
  status: string;
  scheduledFor: string;
  hasDraft: boolean;
  draftPreview: string;
}

export interface PersonalSocialSignal {
  id: string;
  title: string;
  sourceName: string;
  url: string;
  score: number | null;
}

export interface PersonalSocialState {
  profiles: PersonalSocialProfile[];
  activeProfileId: string;
  growth: PersonalSocialGrowthItem[];
  ideas: PersonalSocialIdea[];
  signals: PersonalSocialSignal[];
  lastError: string;
}

export interface PersonalState {
  configured: boolean;
  authenticated: boolean;
  config: PersonalPublicConfig;
  vacancies: PersonalVacancyItem[];
  outreachStats: PersonalOutreachStats;
  outreachDrafts: PersonalOutreachDraft[];
  social: PersonalSocialState;
  lastError: string;
  updatedAt: number;
}

export const INITIAL_PERSONAL_SOCIAL_STATE: PersonalSocialState = {
  profiles: [],
  activeProfileId: '',
  growth: [],
  ideas: [],
  signals: [],
  lastError: '',
};

export const INITIAL_PERSONAL_STATE: PersonalState = {
  configured: false,
  authenticated: false,
  config: {
    atiendeUrl: 'https://atiende.lumenxlabs.com.co',
    cvHarnessUrl: 'https://cv-harness.artagdev.com.co/api',
    socialHarnessUrl: 'https://social-harness.lumenxlabs.com.co/api',
    docHarnessUrl: 'https://doc-harness.lumenxlabs.com.co/api',
    defaultProfileId: '',
    minScore: 65,
    email: '',
    authenticated: false,
  },
  vacancies: [],
  outreachStats: {
    totalCompanies: 0,
    sentToday: 0,
    pendingReview: 0,
    approved: 0,
    sent: 0,
    rejected: 0,
  },
  outreachDrafts: [],
  social: { ...INITIAL_PERSONAL_SOCIAL_STATE },
  lastError: '',
  updatedAt: 0,
};
