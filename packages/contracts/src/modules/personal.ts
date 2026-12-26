export type PersonalTab = 'vacancies' | 'outreach' | 'config';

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
  | 'find_company_email';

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

export interface PersonalState {
  configured: boolean;
  authenticated: boolean;
  config: PersonalPublicConfig;
  vacancies: PersonalVacancyItem[];
  outreachStats: PersonalOutreachStats;
  outreachDrafts: PersonalOutreachDraft[];
  lastError: string;
  updatedAt: number;
}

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
  lastError: '',
  updatedAt: 0,
};
