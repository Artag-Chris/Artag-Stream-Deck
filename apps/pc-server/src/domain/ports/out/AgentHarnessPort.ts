import type {
  AgentConversation,
  AgentHarnessId,
  AgentMessage,
  AgentModelOption,
  AgentPendingRequest,
  AgentRequestOption,
} from '@artag/contracts';

export interface AgentRuntimeStatus {
  available: boolean;
  mode: string;
  detail: string;
}

export interface SendAgentPromptInput {
  prompt: string;
  conversationId?: string;
  clientMsgId?: string;
}

export interface CreateAgentConversationInput {
  prompt: string;
  title?: string;
  model?: string;
  agent?: string;
}

export interface AgentConversationAnnotations {
  pinned?: boolean;
  starred?: boolean;
  archived?: boolean;
}

export interface AgentRequestAnswer {
  kind: AgentRequestOption['kind'];
  value?: string;
  optionId?: string;
  fieldKey?: string;
  multi?: boolean;
}

export interface AgentFocusHints {
  processes: string[];
  titles: string[];
}

export interface AgentHarnessEvent {
  type: string;
  sessionId?: string;
  outcome?: 'succeeded' | 'failed' | 'interrupted';
}

/**
 * Puerto de salida para cualquier harness de agentes (Antigravity, OpenCode, ...).
 * El dominio orquesta el estado, notificaciones y cola de envío; el adaptador
 * traduce a la API/CLI/archivos concretos de cada agente.
 */
export interface AgentHarnessPort {
  readonly id: AgentHarnessId;
  readonly name: string;
  readonly subtitle: string;
  readonly icon: string;

  getCapabilities(): string[];
  getRuntimeStatus(): Promise<AgentRuntimeStatus>;
  listConversations(limit?: number): Promise<AgentConversation[]>;
  getMessages(conversationId: string, limit?: number): Promise<AgentMessage[]>;
  sendPrompt(input: SendAgentPromptInput): Promise<void>;
  createConversation(input: CreateAgentConversationInput): Promise<AgentConversation>;

  updateConversation?(
    conversationId: string,
    annotations: AgentConversationAnnotations
  ): Promise<void>;
  interrupt?(conversationId: string): Promise<void>;
  listPendingRequests?(conversations: AgentConversation[]): Promise<AgentPendingRequest[]>;
  respondRequest?(request: AgentPendingRequest, answer: AgentRequestAnswer): Promise<void>;
  listModels?(): Promise<AgentModelOption[]>;
  listAgents?(): Promise<string[]>;
  setModel?(model: string, conversationId?: string): Promise<void>;
  setAgent?(agent: string, conversationId?: string): Promise<void>;
  getFocusHints?(): AgentFocusHints;
  /** Inicia el proceso/servidor del harness si no está abierto al enfocarlo remotamente. */
  launch?(): Promise<{ ok: boolean; message: string }>;
  /** Reinicia conexiones/cachés internas tras cambiar la configuración del harness. */
  reloadConfig?(): Promise<void> | void;
  /** Avisos opcionales de eventos en vivo; el orquestador reconciliará con polling. */
  subscribeEvents?(listener: (event: AgentHarnessEvent) => void): () => void;
  dispose?(): void;
}
