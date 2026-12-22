import type { ActionResult, ModuleDescriptor, SystemTelemetry } from '@artag/contracts';
import type { DeckUseCases, ModuleStateListener } from '../../domain/ports/in/DeckUseCases.js';
import type { DeckModulePort } from '../../domain/ports/out/DeckModulePort.js';
import type { TelemetryPort } from '../../domain/ports/out/TelemetryPort.js';
import type { BrowserBridgePort } from '../../domain/ports/out/BrowserBridgePort.js';

/** IDs antiguos de módulos aceptados por compatibilidad con clientes ya instalados. */
const MODULE_ID_ALIASES: Record<string, string> = {
  antigravity: 'agents',
};

export class DeckOrchestratorService implements DeckUseCases {
  private readonly modules = new Map<string, DeckModulePort>();
  private readonly stateListeners = new Set<ModuleStateListener>();

  constructor(
    modules: DeckModulePort[],
    private readonly telemetry: TelemetryPort,
    private readonly browserBridge: BrowserBridgePort
  ) {
    for (const mod of modules) {
      this.modules.set(mod.descriptor.id, mod);
      mod.subscribe((state) => {
        for (const listener of this.stateListeners) {
          listener(mod.descriptor.id, state);
        }
      });
    }
  }

  private resolveModule(moduleId: string): DeckModulePort | undefined {
    return this.modules.get(moduleId) ?? this.modules.get(MODULE_ID_ALIASES[moduleId] || '');
  }

  listModules(): ModuleDescriptor[] {
    return Array.from(this.modules.values()).map((m) => m.descriptor);
  }

  async openModule(moduleId: string): Promise<{ result: ActionResult; state?: unknown }> {
    const mod = this.resolveModule(moduleId);
    if (!mod) {
      return {
        result: { ok: false, error: `Módulo no encontrado: ${moduleId}` },
      };
    }

    const result = await mod.onOpen();
    return {
      result,
      state: mod.getState(),
    };
  }

  async executeAction(
    moduleId: string,
    action: string,
    payload?: Record<string, unknown>
  ): Promise<ActionResult> {
    const mod = this.resolveModule(moduleId);
    if (!mod) {
      return { ok: false, error: `Módulo no encontrado: ${moduleId}` };
    }
    return mod.executeAction(action, payload);
  }

  getAllStates(): Record<string, unknown> {
    const states: Record<string, unknown> = {};
    const byAlias: Array<[string, string]> = [];
    for (const [id, mod] of this.modules.entries()) {
      states[id] = mod.getState();
      for (const [alias, target] of Object.entries(MODULE_ID_ALIASES)) {
        if (target === id) byAlias.push([alias, id]);
      }
    }
    // Compatibilidad: clientes antiguos esperan el estado bajo el ID antiguo.
    for (const [alias, id] of byAlias) {
      states[alias] = states[id];
    }
    return states;
  }

  getTelemetry(): SystemTelemetry {
    return this.telemetry.getSnapshot(this.browserBridge.isConnected());
  }

  onModuleStateChange(listener: ModuleStateListener): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }
}
