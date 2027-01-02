import {
  INITIAL_DAVINCI_STATE,
  type ActionResult,
  type DaVinciActionType,
  type DaVinciEditOp,
  type DaVinciMarkerColor,
  type DaVinciPage,
  type DaVinciState,
  type DaVinciTransportAction,
  type DaVinciVideoFormat,
  type ModuleDescriptor,
  type VideoFactoryPhaseId,
} from '@artag/contracts';
import type { DeckModulePort, StateChangeCallback } from '../../../domain/ports/out/DeckModulePort.js';
import type { DaVinciPort } from '../../../domain/ports/out/DaVinciPort.js';
import type { VideoFactoryService } from '../videoFactory/VideoFactoryService.js';
import { buildVideoBrief } from './videoBriefBuilder.js';

const VALID_PAGES = new Set<DaVinciPage>([
  'media',
  'cut',
  'edit',
  'fusion',
  'color',
  'fairlight',
  'deliver',
]);
const VALID_MARKERS = new Set<DaVinciMarkerColor>([
  'Green',
  'Yellow',
  'Red',
  'Blue',
  'Purple',
  'Cyan',
]);
const VALID_TRANSPORT = new Set<DaVinciTransportAction>([
  'play_pause',
  'stop',
  'shuttle_back',
  'shuttle_forward',
  'prev_edit',
  'next_edit',
  'mark_in',
  'mark_out',
]);
const VALID_EDIT_OPS = new Set<DaVinciEditOp>([
  'razor',
  'undo',
  'redo',
  'ripple_delete',
  'zoom_fit',
  'tool_select',
  'tool_blade',
  'toggle_snap',
  'bypass_color',
  'fullscreen',
  'save_project',
]);

export class DaVinciModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'davinci',
    name: 'DaVinci Resolve',
    subtitle: 'Edición, páginas, marcadores y render',
    icon: 'obs',
    accentColor: '#f97316',
    category: 'streaming',
    capabilities: [
      'refresh',
      'launch',
      'focus',
      'switch_page',
      'transport',
      'add_marker',
      'clear_markers_log',
      'edit_op',
      'start_render',
      'capture_still',
      'open_videos_folder',
      'generate_video_brief',
      'refresh_factory',
      'run_video_factory',
      'retry_factory_phase',
    ],
    available: true,
  };

  private state: DaVinciState = { ...INITIAL_DAVINCI_STATE };
  private readonly listeners = new Set<StateChangeCallback>();

  constructor(
    private readonly port: DaVinciPort,
    private readonly factory?: VideoFactoryService
  ) {
    this.state = {
      ...INITIAL_DAVINCI_STATE,
      installed: port.isInstalled(),
      updatedAt: Date.now(),
    };
    if (this.factory) {
      this.factory.subscribe((job) => {
        const jobs = this.state.factoryJobs.filter((j) => j.id !== job.id);
        this.patch({
          activeFactoryJob: job,
          factoryJobs: [job, ...jobs].slice(0, 15),
        });
      });
    }
  }

  getState(): DaVinciState {
    return this.state;
  }

  subscribe(listener: StateChangeCallback): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private patch(partial: Partial<DaVinciState>): void {
    this.state = { ...this.state, ...partial, updatedAt: Date.now() };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  async onOpen(): Promise<ActionResult> {
    await this.refresh();
    return { ok: true, message: this.state.running ? 'DaVinci Resolve listo' : 'DaVinci Resolve cerrado' };
  }

  private async refreshFactory(): Promise<void> {
    if (!this.factory) return;
    const [profiles, jobs] = await Promise.all([
      this.factory.listProfiles(),
      this.factory.listJobs(),
    ]);
    this.patch({
      factoryProfiles: profiles,
      factoryJobs: jobs.slice(0, 15),
      activeFactoryJob: this.state.activeFactoryJob
        ? jobs.find((j) => j.id === this.state.activeFactoryJob?.id) ?? jobs[0] ?? null
        : jobs[0] ?? null,
    });
  }

  private async refresh(): Promise<void> {
    const next = await this.port.getStatus();
    this.patch({
      installed: next.installed,
      running: next.running,
      connected: next.connected,
      lastError: '',
    });
    await this.refreshFactory();
  }

  async executeAction(
    action: string,
    payload: Record<string, unknown> = {}
  ): Promise<ActionResult> {
    const typed = action as DaVinciActionType;

    switch (typed) {
      case 'refresh':
        await this.refresh();
        return { ok: true };

      case 'launch': {
        const ok = await this.port.launch();
        if (!ok) return { ok: false, error: 'DaVinci Resolve no encontrado en el PC' };
        this.patch({ running: true, connected: true, lastError: '' });
        return { ok: true, message: 'Abriendo DaVinci Resolve...' };
      }

      case 'focus': {
        const ok = await this.port.focus();
        return ok
          ? { ok: true, message: 'Ventana de DaVinci al frente' }
          : { ok: false, error: 'Abre DaVinci Resolve primero' };
      }

      case 'switch_page': {
        const page = payload.page as DaVinciPage;
        if (!VALID_PAGES.has(page)) return { ok: false, error: 'Página inválida' };
        const ok = await this.port.switchPage(page);
        if (!ok) return { ok: false, error: 'Abre DaVinci Resolve primero' };
        this.patch({ currentPage: page });
        return { ok: true, message: `Página: ${page}` };
      }

      case 'transport': {
        const t = payload.action as DaVinciTransportAction;
        if (!VALID_TRANSPORT.has(t)) return { ok: false, error: 'Acción de transporte inválida' };
        const ok = await this.port.transport(t);
        return ok ? { ok: true } : { ok: false, error: 'Abre DaVinci Resolve primero' };
      }

      case 'edit_op': {
        const op = payload.op as DaVinciEditOp;
        if (!VALID_EDIT_OPS.has(op)) return { ok: false, error: 'Operación inválida' };
        const ok = await this.port.editOp(op);
        return ok ? { ok: true } : { ok: false, error: 'Abre DaVinci Resolve primero' };
      }

      case 'add_marker': {
        const color = VALID_MARKERS.has(payload.color as DaVinciMarkerColor)
          ? (payload.color as DaVinciMarkerColor)
          : 'Blue';
        const note = typeof payload.note === 'string' ? payload.note.trim().slice(0, 60) : color;
        const ok = await this.port.addMarker(color, note);
        if (!ok) return { ok: false, error: 'Abre DaVinci Resolve primero' };
        const entry = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          color,
          label: note,
          createdAt: Date.now(),
        };
        const markersLog = [entry, ...this.state.markersLog].slice(0, 40);
        this.patch({ lastMarkerLabel: note, lastMarkerAt: entry.createdAt, markersLog });
        return { ok: true, message: `Marcador agregado: ${note}` };
      }

      case 'clear_markers_log':
        this.patch({ markersLog: [], lastMarkerLabel: '', lastMarkerAt: 0 });
        return { ok: true, message: 'Historial de marcadores limpiado' };

      case 'start_render': {
        const ok = await this.port.startRender();
        if (!ok) return { ok: false, error: 'Abre DaVinci Resolve primero' };
        this.patch({ currentPage: 'deliver' });
        return { ok: true, message: 'Abierta página Deliver para renderizar' };
      }

      case 'capture_still': {
        const ok = await this.port.captureStill();
        return ok
          ? { ok: true, message: 'Still capturado (página Color)' }
          : { ok: false, error: 'Abre DaVinci Resolve primero' };
      }

      case 'open_videos_folder': {
        const ok = await this.port.openVideosFolder();
        return ok
          ? { ok: true, message: 'Abriendo carpeta Videos / OBS' }
          : { ok: false, error: 'No se pudo abrir la carpeta Videos' };
      }

      case 'generate_video_brief': {
        const topic = typeof payload.topic === 'string' ? payload.topic.trim() : '';
        if (!topic) return { ok: false, error: 'Escribe la idea o tema del video' };
        const format: DaVinciVideoFormat =
          payload.format === 'short_vertical' ? 'short_vertical' : 'youtube_long';
        const brief = buildVideoBrief(topic, format);
        this.patch({ lastVideoBrief: brief });
        return {
          ok: true,
          message: `Plan creado (${brief.scenes.length} escenas)`,
          data: brief,
        };
      }

      case 'refresh_factory':
        await this.refreshFactory();
        return { ok: true };

      case 'run_video_factory': {
        if (!this.factory) {
          return { ok: false, error: 'Fábrica de Videos no habilitada en este servidor' };
        }
        const topic = typeof payload.topic === 'string' ? payload.topic.trim() : '';
        if (!topic) return { ok: false, error: 'Escribe la idea o tema del video' };
        const format: DaVinciVideoFormat =
          payload.format === 'short_vertical' ? 'short_vertical' : 'youtube_long';
        const profiles =
          this.state.factoryProfiles.length > 0
            ? this.state.factoryProfiles
            : await this.factory.listProfiles();
        const channelId =
          typeof payload.channelId === 'string' && payload.channelId.trim()
            ? payload.channelId.trim()
            : profiles[0]?.id ?? 'artag-test-es';
        try {
          const job = await this.factory.startJob({ channelId, topic, format });
          await this.refreshFactory();
          return {
            ok: true,
            message:
              job.status === 'completed'
                ? '7/7 fases aprobadas'
                : `Revisión requerida en ${job.currentPhase}`,
            data: job,
          };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'No se pudo ejecutar la fábrica',
          };
        }
      }

      case 'retry_factory_phase': {
        if (!this.factory) {
          return { ok: false, error: 'Fábrica de Videos no habilitada en este servidor' };
        }
        const jobId = typeof payload.jobId === 'string' ? payload.jobId.trim() : '';
        const phase = payload.phase as VideoFactoryPhaseId;
        if (!jobId || !phase) return { ok: false, error: 'Falta jobId o phase' };
        try {
          const job = await this.factory.retryPhase(jobId, phase);
          await this.refreshFactory();
          return { ok: true, message: `Fase ${phase} reintentada`, data: job };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'No se pudo reintentar la fase',
          };
        }
      }

      default:
        return { ok: false, error: `Acción desconocida en davinci: ${action}` };
    }
  }
}
