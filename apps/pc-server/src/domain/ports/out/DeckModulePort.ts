import type { ActionResult, ModuleDescriptor } from '@artag/contracts';

export type StateChangeCallback = (state: unknown) => void;

export interface DeckModulePort {
  readonly descriptor: ModuleDescriptor;
  onOpen(): Promise<ActionResult>;
  executeAction(action: string, payload?: Record<string, unknown>): Promise<ActionResult>;
  getState(): unknown;
  subscribe(listener: StateChangeCallback): () => void;
}
