import {
  INITIAL_MACROS_STATE,
  type ActionResult,
  type MacroActionType,
  type MacroKind,
  type MacrosState,
  type ModuleDescriptor,
} from '@artag/contracts';
import type {
  DeckModulePort,
  StateChangeCallback,
} from '../../../domain/ports/out/DeckModulePort.js';
import type { MacrosPort } from '../../../domain/ports/out/MacrosPort.js';

const VALID_KINDS: MacroKind[] = ['app', 'url', 'folder', 'hotkey', 'text'];
const ICON_PATTERN = /^[a-z0-9_-]{1,24}$/i;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

export class MacrosModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'macros',
    name: 'Macros & Lanzador',
    subtitle: 'Botones rápidos: apps, URLs, carpetas y atajos',
    icon: 'macros',
    accentColor: '#f59e0b',
    category: 'productivity',
    capabilities: [
      'refresh',
      'run_macro',
      'save_macro',
      'delete_macro',
      'reorder_macros',
    ],
    available: true,
  };

  private state: MacrosState = {
    ...INITIAL_MACROS_STATE,
    macros: [],
    recentRuns: [],
  };
  private readonly listeners = new Set<StateChangeCallback>();
  private refreshing = false;

  constructor(
    private readonly macrosPort: MacrosPort,
    enableAutoPoll = true
  ) {
    if (enableAutoPoll) {
      void this.refresh();
    }
  }

  async onOpen(): Promise<ActionResult> {
    await this.refresh();
    const count = this.state.macros.length;
    return {
      ok: true,
      message:
        count > 0
          ? `${count} botón${count > 1 ? 'es' : ''} listo${count > 1 ? 's' : ''}`
          : 'Macros listos — crea tu primer botón',
    };
  }

  async executeAction(
    action: string,
    payload: Record<string, unknown> = {}
  ): Promise<ActionResult> {
    const typed = action as MacroActionType;
    try {
      switch (typed) {
        case 'refresh':
          await this.refresh();
          return { ok: true };

        case 'run_macro': {
          const id = typeof payload.id === 'string' ? payload.id.trim() : '';
          if (!id) return { ok: false, error: 'Falta el ID del botón' };
          const macro = this.state.macros.find((m) => m.id === id);
          if (!macro) return { ok: false, error: 'Botón no encontrado' };
          const res = await this.macrosPort.runMacro(macro);
          await this.refresh();
          return res;
        }

        case 'save_macro': {
          const name = typeof payload.name === 'string' ? payload.name.trim() : '';
          const target = typeof payload.target === 'string' ? payload.target.trim() : '';
          const kindRaw = typeof payload.kind === 'string' ? payload.kind : '';
          if (!name) return { ok: false, error: 'Escribe un nombre para el botón' };
          if (!VALID_KINDS.includes(kindRaw as MacroKind)) {
            return { ok: false, error: `Tipo de botón no válido: ${kindRaw || '(vacío)'}` };
          }
          if (!target) {
            return { ok: false, error: 'Escribe el destino o comando del botón' };
          }
          const kind = kindRaw as MacroKind;
          const args = Array.isArray(payload.args)
            ? payload.args
                .map((a) => String(a).trim())
                .filter(Boolean)
                .slice(0, 12)
            : [];
          const iconRaw = typeof payload.icon === 'string' ? payload.icon.trim() : '';
          const colorRaw = typeof payload.color === 'string' ? payload.color.trim() : '';
          const saved = await this.macrosPort.saveMacro({
            id: typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : undefined,
            name,
            subtitle: typeof payload.subtitle === 'string' ? payload.subtitle.trim() : undefined,
            icon: ICON_PATTERN.test(iconRaw) ? iconRaw : undefined,
            color: COLOR_PATTERN.test(colorRaw) ? colorRaw : undefined,
            kind,
            target,
            args,
            workingDir:
              typeof payload.workingDir === 'string' ? payload.workingDir.trim() : undefined,
          });
          await this.refresh();
          return {
            ok: true,
            message: `Botón "${saved.name}" guardado`,
            data: { macro: saved },
          };
        }

        case 'delete_macro': {
          const id = typeof payload.id === 'string' ? payload.id.trim() : '';
          if (!id) return { ok: false, error: 'Falta el ID del botón' };
          await this.macrosPort.deleteMacro(id);
          await this.refresh();
          return { ok: true, message: 'Botón eliminado' };
        }

        case 'reorder_macros': {
          const ids = Array.isArray(payload.ids)
            ? payload.ids.map((id) => String(id))
            : [];
          if (ids.length === 0) return { ok: false, error: 'Lista de orden vacía' };
          await this.macrosPort.reorderMacros(ids);
          await this.refresh();
          return { ok: true, message: 'Orden guardado' };
        }

        default:
          return { ok: false, error: `Acción desconocida: ${action}` };
      }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Error en módulo de macros',
      };
    }
  }

  getState(): MacrosState {
    return this.state;
  }

  subscribe(listener: StateChangeCallback): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.macrosPort.dispose();
  }

  async refresh(): Promise<void> {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      const next = await this.macrosPort.getSnapshot();
      this.state = next;
      for (const listener of this.listeners) {
        listener(this.state);
      }
    } catch {
      // Keep last known state on transient failure
    } finally {
      this.refreshing = false;
    }
  }
}
