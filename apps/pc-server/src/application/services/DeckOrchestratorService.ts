import type { ActionResult, ModuleDescriptor, SystemTelemetry } from '@artag/contracts';
import type { DeckUseCases, ModuleStateListener } from '../../domain/ports/in/DeckUseCases.js';
import type { DeckModulePort } from '../../domain/ports/out/DeckModulePort.js';
import type { TelemetryPort } from '../../domain/ports/out/TelemetryPort.js';
import type { BrowserBridgePort } from '../../domain/ports/out/BrowserBridgePort.js';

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

  listModules(): ModuleDescriptor[] {
    return Array.from(this.modules.values()).map((m) => m.descriptor);
  }

  async openModule(moduleId: string): Promise<{ result: ActionResult; state?: unknown }> {
    const mod = this.modules.get(moduleId);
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
    const mod = this.modules.get(moduleId);
    if (!mod) {
      return { ok: false, error: `Módulo no encontrado: ${moduleId}` };
    }
    return mod.executeAction(action, payload);
  }

  getAllStates(): Record<string, unknown> {
    const states: Record<string, unknown> = {};
    for (const [id, mod] of this.modules.entries()) {
      states[id] = mod.getState();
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
