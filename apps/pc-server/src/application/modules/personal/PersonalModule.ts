import {
  INITIAL_PERSONAL_SOCIAL_STATE,
  INITIAL_PERSONAL_STATE,
  type ActionResult,
  type ModuleDescriptor,
  type PersonalActionType,
  type PersonalState,
} from '@artag/contracts';
import type { DeckModulePort, StateChangeCallback } from '../../../domain/ports/out/DeckModulePort.js';
import type { PersonalHubPort } from '../../../domain/ports/out/PersonalHubPort.js';
import type { SocialHubPort } from '../../../infrastructure/adapters/out/personal/SocialHarnessClient.js';

export class PersonalModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'personal',
    name: 'Carrera & Redes',
    subtitle: 'Vacantes, Outreach en frío y más',
    icon: 'agents',
    accentColor: '#10b981',
    category: 'system',
    capabilities: [
      'refresh',
      'configure',
      'login',
      'logout',
      'set_vacancy_status',
      'generate_resume',
      'sync_outreach',
      'approve_draft',
      'reject_draft',
      'mark_draft_sent',
      'create_follow_up',
      'find_company_email',
      'social_refresh',
      'social_select_profile',
      'social_run_cycle',
      'social_request_draft',
      'social_mark_published',
      'social_update_idea_status',
      'social_add_inspiration',
    ],
    available: true,
  };

  private state: PersonalState;
  private readonly listeners = new Set<StateChangeCallback>();

  constructor(
    private readonly hub: PersonalHubPort,
    private readonly socialHub?: SocialHubPort
  ) {
    this.state = {
      ...INITIAL_PERSONAL_STATE,
      configured: hub.isConfigured(),
      authenticated: hub.isAuthenticated(),
      config: hub.getPublicConfig(),
    };
  }

  getState(): PersonalState {
    return this.state;
  }

  subscribe(listener: StateChangeCallback): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private patchState(partial: Partial<PersonalState>): void {
    this.state = { ...this.state, ...partial, updatedAt: Date.now() };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  async onOpen(): Promise<ActionResult> {
    if (!this.hub.isAuthenticated()) {
      this.patchState({
        configured: this.hub.isConfigured(),
        authenticated: false,
        config: this.hub.getPublicConfig(),
        lastError: '',
      });
      return { ok: true, message: 'Inicia sesión una vez en atiende para activar Carrera & Redes' };
    }
    return this.refreshAll();
  }

  async refreshAll(): Promise<ActionResult> {
    const config = this.hub.getPublicConfig();
    if (!this.hub.isAuthenticated()) {
      this.patchState({
        configured: this.hub.isConfigured(),
        authenticated: false,
        config,
        lastError: '',
      });
      return { ok: false, error: 'Sin sesión activa de atiende' };
    }

    try {
      const [vacancies, outreachStats, outreachDrafts] = await Promise.all([
        this.hub.fetchVacancies({ minScore: config.minScore, limit: 40 }),
        this.hub.fetchOutreachStats(),
        this.hub.fetchOutreachDrafts(),
      ]);
      this.patchState({
        configured: true,
        authenticated: this.hub.isAuthenticated(),
        config: this.hub.getPublicConfig(),
        vacancies,
        outreachStats,
        outreachDrafts,
        lastError: '',
      });
      return {
        ok: true,
        message: `${vacancies.length} vacantes · ${outreachStats.pendingReview} borradores en revisión`,
      };
    } catch (err) {
      const message = (err as Error).message || 'Error consultando cv-harness';
      this.patchState({
        authenticated: this.hub.isAuthenticated(),
        config: this.hub.getPublicConfig(),
        lastError: message,
      });
      return { ok: false, error: message };
    }
  }

  async executeAction(
    action: string,
    payload: Record<string, unknown> = {}
  ): Promise<ActionResult> {
    const act = action as PersonalActionType;
    switch (act) {
      case 'refresh':
        return this.refreshAll();

      case 'configure': {
        const next = this.hub.updateConfig({
          atiendeUrl: typeof payload.atiendeUrl === 'string' ? payload.atiendeUrl : undefined,
          cvHarnessUrl: typeof payload.cvHarnessUrl === 'string' ? payload.cvHarnessUrl : undefined,
          socialHarnessUrl:
            typeof payload.socialHarnessUrl === 'string' ? payload.socialHarnessUrl : undefined,
          docHarnessUrl: typeof payload.docHarnessUrl === 'string' ? payload.docHarnessUrl : undefined,
          defaultProfileId:
            typeof payload.defaultProfileId === 'string' ? payload.defaultProfileId : undefined,
          minScore: typeof payload.minScore === 'number' ? payload.minScore : undefined,
        });
        this.patchState({
          configured: this.hub.isConfigured(),
          authenticated: this.hub.isAuthenticated(),
          config: next,
          lastError: '',
        });
        return { ok: true, message: 'Configuración guardada en el PC' };
      }

      case 'login': {
        const email = typeof payload.email === 'string' ? payload.email : '';
        const password = typeof payload.password === 'string' ? payload.password : '';
        const res = await this.hub.login(email, password);
        if (!res.ok) {
          this.patchState({
            authenticated: false,
            config: this.hub.getPublicConfig(),
            lastError: res.error || 'No se pudo iniciar sesión',
          });
          return { ok: false, error: res.error || 'No se pudo iniciar sesión' };
        }
        await this.refreshAll();
        return { ok: true, message: `Sesión iniciada como ${res.email || email}` };
      }

      case 'logout': {
        this.hub.logout();
        this.patchState({
          authenticated: false,
          config: this.hub.getPublicConfig(),
          vacancies: [],
          outreachDrafts: [],
          outreachStats: { ...INITIAL_PERSONAL_STATE.outreachStats },
          social: { ...INITIAL_PERSONAL_SOCIAL_STATE },
          lastError: '',
        });
        return { ok: true, message: 'Sesión cerrada' };
      }

      case 'set_vacancy_status': {
        const id = typeof payload.id === 'string' ? payload.id.trim() : '';
        const status = payload.status === 'APPLIED' || payload.status === 'IGNORED' ? payload.status : null;
        if (!id || !status) return { ok: false, error: 'id o status inválido' };
        const profileId = typeof payload.profileId === 'string' ? payload.profileId : undefined;
        const res = await this.hub.setVacancyStatus(id, status, profileId);
        if (!res.ok) return { ok: false, error: res.error || 'No se pudo actualizar vacante' };
        await this.refreshAll();
        return { ok: true, message: status === 'APPLIED' ? 'Vacante marcada como aplicada' : 'Vacante descartada' };
      }

      case 'generate_resume': {
        const id = typeof payload.id === 'string' ? payload.id.trim() : '';
        if (!id) return { ok: false, error: 'Falta id de vacante' };
        const profileId = typeof payload.profileId === 'string' ? payload.profileId : undefined;
        const res = await this.hub.generateResume(id, profileId);
        if (!res.ok) return { ok: false, error: res.error || 'No se pudo encolar HV' };
        return { ok: true, message: res.message || 'HV encolada' };
      }

      case 'sync_outreach': {
        const limit = typeof payload.limit === 'number' ? payload.limit : 5;
        const res = await this.hub.syncOutreachFromVacancies(limit);
        if (!res.ok) return { ok: false, error: res.error || 'Error sincronizando outreach' };
        await this.refreshAll();
        return { ok: true, message: res.message || 'Sincronización completada' };
      }

      case 'approve_draft': {
        const id = typeof payload.id === 'string' ? payload.id.trim() : '';
        if (!id) return { ok: false, error: 'Falta id de borrador' };
        const subject = typeof payload.subject === 'string' ? payload.subject : undefined;
        const bodyText = typeof payload.bodyText === 'string' ? payload.bodyText : undefined;
        const edits = subject !== undefined || bodyText !== undefined ? { subject, bodyText } : undefined;
        const res = await this.hub.approveDraft(id, edits);
        if (!res.ok) return { ok: false, error: res.error || 'No se pudo aprobar borrador' };
        await this.refreshAll();
        return { ok: true, message: 'Borrador aprobado' };
      }

      case 'reject_draft': {
        const id = typeof payload.id === 'string' ? payload.id.trim() : '';
        if (!id) return { ok: false, error: 'Falta id de borrador' };
        const notes = typeof payload.notes === 'string' ? payload.notes : undefined;
        const res = await this.hub.rejectDraft(id, notes);
        if (!res.ok) return { ok: false, error: res.error || 'No se pudo rechazar borrador' };
        await this.refreshAll();
        return { ok: true, message: 'Borrador rechazado' };
      }

      case 'mark_draft_sent': {
        const id = typeof payload.id === 'string' ? payload.id.trim() : '';
        if (!id) return { ok: false, error: 'Falta id de borrador' };
        const res = await this.hub.markDraftSent(id);
        if (!res.ok) return { ok: false, error: res.error || 'No se pudo marcar como enviado' };
        await this.refreshAll();
        return { ok: true, message: 'Marcado como enviado' };
      }

      case 'create_follow_up': {
        const id = typeof payload.id === 'string' ? payload.id.trim() : '';
        if (!id) return { ok: false, error: 'Falta id de borrador' };
        const res = await this.hub.createFollowUp(id);
        if (!res.ok) return { ok: false, error: res.error || 'No se pudo crear seguimiento' };
        await this.refreshAll();
        return { ok: true, message: 'Follow-up creado' };
      }

      case 'find_company_email': {
        const companyId = typeof payload.companyId === 'string' ? payload.companyId.trim() : '';
        if (!companyId) return { ok: false, error: 'Falta companyId' };
        const res = await this.hub.findCompanyEmail(companyId);
        if (!res.ok) return { ok: false, error: res.error || 'No se encontró correo' };
        await this.refreshAll();
        return {
          ok: true,
          message: res.email ? `Correo encontrado: ${res.email}` : 'No se encontró correo público',
        };
      }

      case 'social_refresh':
        return this.refreshSocial();

      case 'social_select_profile': {
        const profileId = typeof payload.profileId === 'string' ? payload.profileId.trim() : '';
        this.patchState({ social: { ...this.state.social, activeProfileId: profileId } });
        return this.refreshSocial(profileId);
      }

      case 'social_run_cycle': {
        if (!this.socialHub) return { ok: false, error: 'social-harness no configurado' };
        const profileId =
          (typeof payload.profileId === 'string' ? payload.profileId.trim() : '') ||
          this.state.social.activeProfileId;
        if (!profileId) return { ok: false, error: 'Selecciona un perfil social primero' };
        const res = await this.socialHub.runProfileCycle(profileId);
        if (!res.ok) return { ok: false, error: res.error || 'No se pudo iniciar el ciclo' };
        return { ok: true, message: 'Ciclo de tendencias encolado en social-harness' };
      }

      case 'social_request_draft': {
        if (!this.socialHub) return { ok: false, error: 'social-harness no configurado' };
        const ideaId = typeof payload.ideaId === 'string' ? payload.ideaId.trim() : '';
        if (!ideaId) return { ok: false, error: 'Falta ideaId' };
        const res = await this.socialHub.requestIdeaDraft(ideaId);
        if (!res.ok) return { ok: false, error: res.error || 'No se pudo pedir el borrador' };
        return { ok: true, message: 'Borrador encolado en social-harness' };
      }

      case 'social_update_idea_status': {
        if (!this.socialHub) return { ok: false, error: 'social-harness no configurado' };
        const ideaId = typeof payload.ideaId === 'string' ? payload.ideaId.trim() : '';
        const status = typeof payload.status === 'string' ? payload.status.trim() : '';
        if (!ideaId || !status) return { ok: false, error: 'Falta ideaId o status' };
        const res = await this.socialHub.updateIdeaStatus(ideaId, status);
        if (!res.ok) return { ok: false, error: res.error || 'No se pudo actualizar idea' };
        await this.refreshSocial();
        return { ok: true, message: 'Estado de idea actualizado' };
      }

      case 'social_mark_published': {
        if (!this.socialHub) return { ok: false, error: 'social-harness no configurado' };
        const ideaId = typeof payload.ideaId === 'string' ? payload.ideaId.trim() : '';
        const url = typeof payload.url === 'string' ? payload.url.trim() : undefined;
        if (!ideaId) return { ok: false, error: 'Falta ideaId' };
        const res = await this.socialHub.markIdeaPublished(ideaId, url);
        if (!res.ok) return { ok: false, error: res.error || 'No se pudo marcar como publicada' };
        await this.refreshSocial();
        return { ok: true, message: 'Marcada como publicada' };
      }

      case 'social_add_inspiration': {
        if (!this.socialHub) return { ok: false, error: 'social-harness no configurado' };
        const profileId =
          (typeof payload.profileId === 'string' ? payload.profileId.trim() : '') ||
          this.state.social.activeProfileId;
        const text = typeof payload.text === 'string' ? payload.text.trim() : '';
        const url = typeof payload.url === 'string' ? payload.url.trim() : undefined;
        if (!profileId || (!text && !url)) {
          return { ok: false, error: 'Indica perfil y texto o enlace' };
        }
        const res = await this.socialHub.addInspiration(profileId, text, url);
        if (!res.ok) return { ok: false, error: res.error || 'No se pudo guardar inspiración' };
        await this.refreshSocial(profileId);
        return { ok: true, message: 'Inspiración enviada a social-harness' };
      }

      default:
        return { ok: false, error: `Acción desconocida en personal: ${action}` };
    }
  }

  async refreshSocial(preferredProfileId?: string): Promise<ActionResult> {
    if (!this.socialHub) {
      return { ok: false, error: 'social-harness no está conectado' };
    }
    if (!this.hub.isAuthenticated()) {
      return { ok: false, error: 'Inicia sesión en atiende primero' };
    }
    try {
      const profiles = await this.socialHub.fetchProfiles();
      const activeProfileId =
        preferredProfileId ||
        (this.state.social.activeProfileId &&
        profiles.some((p) => p.id === this.state.social.activeProfileId)
          ? this.state.social.activeProfileId
          : profiles[0]?.id || '');
      const [growth, ideas, signals] = activeProfileId
        ? await Promise.all([
            this.socialHub.fetchGrowth(activeProfileId),
            this.socialHub.fetchIdeas(activeProfileId),
            this.socialHub.fetchSignals(activeProfileId),
          ])
        : [[], [], []];
      this.patchState({
        social: {
          profiles,
          activeProfileId,
          growth,
          ideas,
          signals,
          lastError: '',
        },
      });
      return {
        ok: true,
        message: `${ideas.length} ideas · ${signals.length} tendencias cargadas`,
      };
    } catch (err) {
      const message = (err as Error).message || 'Error consultando social-harness';
      this.patchState({
        social: { ...this.state.social, lastError: message },
      });
      return { ok: false, error: message };
    }
  }
}
