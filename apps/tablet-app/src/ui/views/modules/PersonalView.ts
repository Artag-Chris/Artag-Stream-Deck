import {
  INITIAL_PERSONAL_STATE,
  type PersonalOutreachDraft,
  type PersonalState,
  type PersonalTab,
} from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';
import { renderPersonalSocialTab } from './PersonalSocialTab';
import '../../styles/personal.css';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getPersonalState(store: AppStore): PersonalState {
  return (store.getState().moduleStates.personal as PersonalState | undefined) ?? INITIAL_PERSONAL_STATE;
}

export class PersonalViewController {
  private root: HTMLElement | null = null;
  private store: AppStore | null = null;
  private activeTab: PersonalTab = 'vacancies';
  private draftFilter: 'pending_review' | 'approved' | 'all' = 'pending_review';
  private lastSignature = '';

  mount(container: HTMLElement, store: AppStore): void {
    this.root = container;
    this.store = store;
    const state = getPersonalState(store);
    if (!state.authenticated) {
      this.activeTab = 'config';
    }
    this.lastSignature = '';
    this.render(store);
  }

  update(store: AppStore): void {
    this.store = store;
    if (!this.root) return;
    const state = getPersonalState(store);
    const sig = JSON.stringify([
      this.activeTab,
      this.draftFilter,
      state.authenticated,
      state.updatedAt,
      state.lastError,
      state.vacancies.length,
      state.outreachDrafts.length,
      state.outreachStats,
      state.social.ideas.length,
      state.social.signals.length,
      state.social.growth.length,
      state.social.activeProfileId,
      state.social.lastError,
    ]);
    if (sig === this.lastSignature) return;
    // Do not wipe form inputs while the user is typing in Config tab
    if (
      this.activeTab === 'config' &&
      this.root.querySelector('input:focus')
    ) {
      return;
    }
    this.render(store);
  }

  unmount(): void {
    this.root = null;
    this.store = null;
    this.lastSignature = '';
  }

  private render(store: AppStore): void {
    if (!this.root) return;
    const state = getPersonalState(store);
    this.lastSignature = JSON.stringify([
      this.activeTab,
      this.draftFilter,
      state.authenticated,
      state.updatedAt,
      state.lastError,
      state.vacancies.length,
      state.outreachDrafts.length,
      state.outreachStats,
      state.social.ideas.length,
      state.social.signals.length,
      state.social.growth.length,
      state.social.activeProfileId,
      state.social.lastError,
    ]);

    const pendingCount = state.outreachStats.pendingReview;
    this.root.innerHTML = `
      <div class="personal-view">
        <div class="personal-head">
          <div class="personal-head-left">
            <button type="button" class="modal-btn" id="personalBackBtn">${ICONS.back || ''} Inicio</button>
            <div>
              <h2 class="personal-title">Carrera & Redes</h2>
              <p class="personal-sub">${
                state.authenticated
                  ? `Sesión activa: ${escapeHtml(state.config.email || 'atiende')}`
                  : 'Conecta atiende una vez en el PC para no volver a escribir contraseñas'
              }</p>
            </div>
          </div>
          <div class="personal-actions">
            ${
              state.authenticated
                ? `<button type="button" class="modal-btn" id="personalRefreshBtn">↻ Actualizar</button>`
                : ''
            }
          </div>
        </div>

        <div class="personal-tabs">
          <button type="button" class="personal-tab${this.activeTab === 'vacancies' ? ' active' : ''}" data-tab="vacancies">
            Vacantes <span class="personal-badge">${state.vacancies.length}</span>
          </button>
          <button type="button" class="personal-tab${this.activeTab === 'outreach' ? ' active' : ''}" data-tab="outreach">
            En frío <span class="personal-badge">${pendingCount}</span>
          </button>
          <button type="button" class="personal-tab${this.activeTab === 'social' ? ' active' : ''}" data-tab="social">
            Redes <span class="personal-badge">${state.social.ideas.length}</span>
          </button>
          <button type="button" class="personal-tab${this.activeTab === 'config' ? ' active' : ''}" data-tab="config">
            Conexión
          </button>
        </div>

        ${state.lastError ? `<div class="personal-error">${escapeHtml(state.lastError)}</div>` : ''}
        <div id="personalTabBody"></div>
      </div>
    `;

    this.root.querySelector('#personalBackBtn')?.addEventListener('click', () => store.goHome());
    this.root.querySelector('#personalRefreshBtn')?.addEventListener('click', () => {
      void store.triggerAction('personal', 'refresh');
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = (btn.dataset.tab as PersonalTab) || 'vacancies';
        this.lastSignature = '';
        this.render(store);
      });
    });

    const body = this.root.querySelector<HTMLElement>('#personalTabBody');
    if (!body) return;
    if (this.activeTab === 'vacancies') {
      this.renderVacancies(body, store, state);
    } else if (this.activeTab === 'outreach') {
      this.renderOutreach(body, store, state);
    } else if (this.activeTab === 'social') {
      renderPersonalSocialTab(body, store, state);
    } else {
      this.renderConfig(body, store, state);
    }
  }

  private renderVacancies(body: HTMLElement, store: AppStore, state: PersonalState): void {
    if (!state.authenticated) {
      body.innerHTML = `<div class="personal-empty">Inicia sesión en la pestaña <strong>Conexión</strong> para cargar tus vacantes de <code>cv-harness</code>.</div>`;
      return;
    }
    if (!state.vacancies.length) {
      body.innerHTML = `<div class="personal-empty">No hay vacantes con score ≥ ${state.config.minScore}. Pulsa <strong>Actualizar</strong> o baja el mínimo en Conexión.</div>`;
      return;
    }

    const list = document.createElement('div');
    list.className = 'personal-list';

    for (const v of state.vacancies) {
      const card = document.createElement('div');
      card.className = 'personal-card';
      const scoreCls = (v.bestScore ?? 0) >= 75 ? 'personal-score' : 'personal-score mid';
      card.innerHTML = `
        <div class="personal-card-top">
          <div>
            <h3 class="personal-card-title">${escapeHtml(v.title)}</h3>
            <div class="personal-card-meta">${escapeHtml(v.company)}${v.location ? ` · ${escapeHtml(v.location)}` : ''}</div>
          </div>
          ${v.bestScore !== null ? `<span class="${scoreCls}">${v.bestScore}%</span>` : ''}
        </div>
        <div class="personal-chips">
          ${v.modality ? `<span class="personal-chip">${escapeHtml(v.modality)}</span>` : ''}
          ${v.seniority ? `<span class="personal-chip">${escapeHtml(v.seniority)}</span>` : ''}
          ${v.sourceName ? `<span class="personal-chip">${escapeHtml(v.sourceName)}</span>` : ''}
          <span class="personal-chip">${escapeHtml(v.status)}</span>
          ${v.hasDraft ? `<span class="personal-chip">HV lista</span>` : ''}
        </div>
        <div class="personal-actions">
          ${v.url ? `<button type="button" class="modal-btn primary" data-open-url>Aplicar ↗</button>` : ''}
          ${v.url ? `<button type="button" class="modal-btn" data-copy-url>Copiar URL</button>` : ''}
          <button type="button" class="modal-btn" data-gen-cv>Generar HV</button>
          <button type="button" class="modal-btn" data-mark-applied>Aplicada</button>
          <button type="button" class="modal-btn danger-btn" data-mark-ignored>Descartar</button>
        </div>
      `;

      card.querySelector('[data-open-url]')?.addEventListener('click', () => {
        window.open(v.url, '_blank', 'noopener');
      });
      card.querySelector('[data-copy-url]')?.addEventListener('click', () => {
        void navigator.clipboard?.writeText(v.url);
      });
      card.querySelector('[data-gen-cv]')?.addEventListener('click', () => {
        void store.triggerAction('personal', 'generate_resume', { id: v.id, profileId: v.profileId });
      });
      card.querySelector('[data-mark-applied]')?.addEventListener('click', () => {
        void store.triggerAction('personal', 'set_vacancy_status', {
          id: v.id,
          status: 'APPLIED',
          profileId: v.profileId,
        });
      });
      card.querySelector('[data-mark-ignored]')?.addEventListener('click', () => {
        void store.triggerAction('personal', 'set_vacancy_status', {
          id: v.id,
          status: 'IGNORED',
          profileId: v.profileId,
        });
      });
      list.appendChild(card);
    }

    body.innerHTML = '';
    body.appendChild(list);
  }

  private renderOutreach(body: HTMLElement, store: AppStore, state: PersonalState): void {
    if (!state.authenticated) {
      body.innerHTML = `<div class="personal-empty">Inicia sesión en la pestaña <strong>Conexión</strong> para revisar borradores de Outreach en frío.</div>`;
      return;
    }

    const st = state.outreachStats;
    const filtered: PersonalOutreachDraft[] =
      this.draftFilter === 'all'
        ? state.outreachDrafts
        : state.outreachDrafts.filter((d) => d.approvalStatus === this.draftFilter);

    body.innerHTML = `
      <div class="personal-stats">
        <div class="personal-stat"><strong>${st.pendingReview}</strong><span>En revisión</span></div>
        <div class="personal-stat"><strong>${st.approved}</strong><span>Aprobados</span></div>
        <div class="personal-stat"><strong>${st.sentToday}</strong><span>Enviados hoy</span></div>
        <div class="personal-stat"><strong>${st.sent}</strong><span>Total enviados</span></div>
      </div>
      <div class="personal-toolbar">
        <button type="button" class="personal-tab${this.draftFilter === 'pending_review' ? ' active' : ''}" data-filter="pending_review">Por aprobar</button>
        <button type="button" class="personal-tab${this.draftFilter === 'approved' ? ' active' : ''}" data-filter="approved">Aprobados</button>
        <button type="button" class="personal-tab${this.draftFilter === 'all' ? ' active' : ''}" data-filter="all">Todos</button>
        <button type="button" class="modal-btn primary" id="personalSyncOutreachBtn">↻ Traer de vacantes</button>
      </div>
      <div class="personal-list" id="personalDraftList"></div>
    `;

    body.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.draftFilter = (btn.dataset.filter as 'pending_review' | 'approved' | 'all') || 'pending_review';
        this.lastSignature = '';
        this.render(store);
      });
    });
    body.querySelector('#personalSyncOutreachBtn')?.addEventListener('click', () => {
      void store.triggerAction('personal', 'sync_outreach', { limit: 5 });
    });

    const listEl = body.querySelector<HTMLElement>('#personalDraftList');
    if (!listEl) return;

    if (!filtered.length) {
      listEl.innerHTML = `<div class="personal-empty">No hay borradores en este filtro. Pulsa <strong>Traer de vacantes</strong> para preparar un lote nuevo.</div>`;
      return;
    }

    for (const d of filtered) {
      const card = document.createElement('div');
      card.className = 'personal-card';
      const mailtoHref = d.contactEmail
        ? `mailto:${encodeURIComponent(d.contactEmail)}?subject=${encodeURIComponent(d.subject)}&body=${encodeURIComponent(d.bodyText)}`
        : '';
      card.innerHTML = `
        <div class="personal-card-top">
          <div>
            <h3 class="personal-card-title">${escapeHtml(d.companyName)}</h3>
            <div class="personal-card-meta">${escapeHtml(d.contactEmail || 'Sin correo aún')}${d.domain ? ` · ${escapeHtml(d.domain)}` : ''}</div>
          </div>
          ${d.fitScore !== null ? `<span class="personal-score">${d.fitScore}%</span>` : ''}
        </div>
        <div class="personal-chips">
          <span class="personal-chip">${escapeHtml(d.approvalStatus)}</span>
          ${d.segment ? `<span class="personal-chip">${escapeHtml(d.segment)}</span>` : ''}
          ${d.language ? `<span class="personal-chip">${escapeHtml(d.language.toUpperCase())}</span>` : ''}
        </div>
        <div class="personal-card-meta"><strong>Asunto:</strong> ${escapeHtml(d.subject)}</div>
        <pre class="personal-body">${escapeHtml(d.bodyText)}</pre>
        <div class="personal-actions">
          ${d.approvalStatus === 'pending_review' ? `<button type="button" class="modal-btn primary" data-approve>Aprobar</button>` : ''}
          ${d.approvalStatus === 'pending_review' ? `<button type="button" class="modal-btn danger-btn" data-reject>Rechazar</button>` : ''}
          <button type="button" class="modal-btn" data-copy-body>Copiar mensaje</button>
          ${mailtoHref ? `<button type="button" class="modal-btn" data-mailto>Abrir correo</button>` : ''}
          ${!d.contactEmail && d.companyId ? `<button type="button" class="modal-btn" data-find-email>Buscar email</button>` : ''}
          ${d.approvalStatus === 'approved' ? `<button type="button" class="modal-btn primary" data-mark-sent>Marcar enviado</button>` : ''}
          ${d.approvalStatus === 'sent' ? `<button type="button" class="modal-btn" data-followup>Follow-up</button>` : ''}
        </div>
      `;

      card.querySelector('[data-approve]')?.addEventListener('click', () => {
        void store.triggerAction('personal', 'approve_draft', { id: d.id });
      });
      card.querySelector('[data-reject]')?.addEventListener('click', () => {
        void store.triggerAction('personal', 'reject_draft', { id: d.id });
      });
      card.querySelector('[data-copy-body]')?.addEventListener('click', () => {
        void navigator.clipboard?.writeText(`Asunto: ${d.subject}\n\n${d.bodyText}`);
      });
      card.querySelector('[data-mailto]')?.addEventListener('click', () => {
        if (mailtoHref) window.open(mailtoHref, '_blank');
      });
      card.querySelector('[data-find-email]')?.addEventListener('click', () => {
        void store.triggerAction('personal', 'find_company_email', { companyId: d.companyId });
      });
      card.querySelector('[data-mark-sent]')?.addEventListener('click', () => {
        void store.triggerAction('personal', 'mark_draft_sent', { id: d.id });
      });
      card.querySelector('[data-followup]')?.addEventListener('click', () => {
        void store.triggerAction('personal', 'create_follow_up', { id: d.id });
      });
      listEl.appendChild(card);
    }
  }

  private renderConfig(body: HTMLElement, store: AppStore, state: PersonalState): void {
    const cfg = state.config;
    body.innerHTML = `
      <form class="personal-form" id="personalLoginForm">
        <strong>${state.authenticated ? 'Sesión activa en atiende' : 'Iniciar sesión en atiende (solo 1 vez)'}</strong>
        <label>
          Correo
          <input type="email" id="personalEmailInput" value="${escapeHtml(cfg.email)}" placeholder="tu@correo.com" required />
        </label>
        <label>
          Contraseña
          <input type="password" id="personalPassInput" placeholder="Tu contraseña de atiende" required />
        </label>
        <div class="personal-actions">
          <button type="submit" class="modal-btn primary">${state.authenticated ? 'Renovar sesión' : 'Conectar'}</button>
          ${state.authenticated ? `<button type="button" class="modal-btn danger-btn" id="personalLogoutBtn">Cerrar sesión</button>` : ''}
        </div>
      </form>

      <form class="personal-form" id="personalUrlsForm">
        <strong>URLs de los Dockers (VM104 o públicas)</strong>
        <label>
          atiende URL
          <input type="url" id="personalAtiendeUrl" value="${escapeHtml(cfg.atiendeUrl)}" required />
        </label>
        <label>
          cv-harness API URL
          <input type="url" id="personalCvUrl" value="${escapeHtml(cfg.cvHarnessUrl)}" required />
        </label>
        <label>
          social-harness API URL
          <input type="url" id="personalSocialUrl" value="${escapeHtml(cfg.socialHarnessUrl)}" required />
        </label>
        <label>
          Score mínimo vacantes (%)
          <input type="number" id="personalMinScore" min="0" max="100" value="${cfg.minScore}" />
        </label>
        <label>
          Profile ID por defecto (opcional)
          <input type="text" id="personalProfileId" value="${escapeHtml(cfg.defaultProfileId)}" placeholder="Deja vacío para ver todos" />
        </label>
        <div class="personal-actions">
          <button type="submit" class="modal-btn primary">Guardar URLs</button>
        </div>
      </form>
    `;

    body.querySelector('#personalLoginForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const email = (body.querySelector('#personalEmailInput') as HTMLInputElement).value;
      const password = (body.querySelector('#personalPassInput') as HTMLInputElement).value;
      void store.triggerAction('personal', 'login', { email, password });
    });

    body.querySelector('#personalLogoutBtn')?.addEventListener('click', () => {
      void store.triggerAction('personal', 'logout');
    });

    body.querySelector('#personalUrlsForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const atiendeUrl = (body.querySelector('#personalAtiendeUrl') as HTMLInputElement).value;
      const cvHarnessUrl = (body.querySelector('#personalCvUrl') as HTMLInputElement).value;
      const socialHarnessUrl = (body.querySelector('#personalSocialUrl') as HTMLInputElement).value;
      const minScore = Number((body.querySelector('#personalMinScore') as HTMLInputElement).value || 65);
      const defaultProfileId = (body.querySelector('#personalProfileId') as HTMLInputElement).value;
      void store.triggerAction('personal', 'configure', {
        atiendeUrl,
        cvHarnessUrl,
        socialHarnessUrl,
        minScore,
        defaultProfileId,
      });
    });
  }
}
