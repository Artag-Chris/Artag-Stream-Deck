import type { ActionResult, ModuleDescriptor, SystemTelemetry } from '@artag/contracts';

export type ModuleStateListener = (moduleId: string, state: unknown) => void;

export interface DeckUseCases {
  listModules(): ModuleDescriptor[];
  openModule(moduleId: string): Promise<{ result: ActionResult; state?: unknown }>;
  executeAction(
    moduleId: string,
    action: string,
    payload?: Record<string, unknown>
  ): Promise<ActionResult>;
  getAllStates(): Record<string, unknown>;
  getTelemetry(): SystemTelemetry;
  onModuleStateChange(listener: ModuleStateListener): () => void;
}
