import type {
  AgentHarnessConfigField,
  AgentHarnessConfigValue,
  AgentHarnessId,
} from '@artag/contracts';

export interface HarnessConfigSnapshot {
  harnessId: AgentHarnessId;
  /** Solo valores no secretos; nunca incluye tokens ni contraseñas. */
  values: Record<string, AgentHarnessConfigValue>;
  /** Indica qué campos secretos tienen un valor guardado localmente. */
  secretsSet: Record<string, boolean>;
}

export interface HarnessConfigUpdateResult {
  snapshot: HarnessConfigSnapshot;
  changed: boolean;
  error?: string;
}

/**
 * Persistencia local de configuración por harness. Los secretos se guardan
 * aparte y solo se exponen mediante getSecret() al adaptador que los necesita.
 */
export interface HarnessConfigPort {
  get(harnessId: AgentHarnessId): HarnessConfigSnapshot;
  update(
    harnessId: AgentHarnessId,
    patch: Record<string, unknown>
  ): HarnessConfigUpdateResult;
  getSecret(harnessId: AgentHarnessId, key: string): string;
  getFields(harnessId: AgentHarnessId): AgentHarnessConfigField[];
}
