import type { ActionResult, ModuleDescriptor, SystemTelemetry } from './module.js';

// Tablet App -> PC Server
export type ClientToServerMessage =
  | { type: 'modules:list'; requestId?: string }
  | { type: 'module:open'; requestId: string; moduleId: string }
  | {
      type: 'module:action';
      requestId: string;
      moduleId: string;
      action: string;
      payload?: Record<string, unknown>;
    }
  | { type: 'ping'; ts: number };

// PC Server -> Tablet App
export type ServerToClientMessage =
  | {
      type: 'hello';
      serverVersion: string;
      modules: ModuleDescriptor[];
      states: Record<string, unknown>;
      telemetry: SystemTelemetry;
    }
  | { type: 'modules:list:result'; requestId?: string; modules: ModuleDescriptor[] }
  | {
      type: 'module:opened';
      requestId: string;
      moduleId: string;
      result: ActionResult;
      state?: unknown;
    }
  | {
      type: 'action:result';
      requestId: string;
      moduleId: string;
      action: string;
      result: ActionResult;
    }
  | { type: 'module:state'; moduleId: string; state: unknown }
  | { type: 'telemetry'; telemetry: SystemTelemetry }
  | { type: 'error'; requestId?: string; error: string }
  | { type: 'pong'; ts: number };

// Browser Extension Bridge -> PC Server
export type BridgeToServerMessage =
  | { type: 'bridge:hello'; browser: string; version: string }
  | { type: 'bridge:event'; channel: string; event: string; payload: unknown }
  | {
      type: 'bridge:response';
      requestId: string;
      ok: boolean;
      data?: unknown;
      error?: string;
    };

// PC Server -> Browser Extension Bridge
export type ServerToBridgeMessage = {
  type: 'bridge:command';
  requestId: string;
  target: string;
  command: string;
  payload?: Record<string, unknown>;
};
