import type { AgentHarnessId } from '@artag/contracts';

export interface AgentAnnotation {
  pinned?: boolean;
  starred?: boolean;
  archived?: boolean;
}

/**
 * Anotaciones locales (fijar / estrella / archivar) por harness y conversación.
 * Permiten paridad de funciones incluso cuando el agente no ofrece API nativa.
 */
export interface AgentAnnotationsPort {
  get(harnessId: AgentHarnessId, conversationId: string): AgentAnnotation | undefined;
  set(
    harnessId: AgentHarnessId,
    conversationId: string,
    patch: AgentAnnotation
  ): AgentAnnotation;
}
