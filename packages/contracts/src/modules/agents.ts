export type AgentHarnessId = string;

export type AgentRunState = 'idle' | 'running' | 'cancelling' | 'unknown';

export type AgentTaskOutcome = 'succeeded' | 'failed' | 'interrupted';

export type AgentHarnessConfigValue = string | number | boolean;

export interface AgentHarnessConfigOption {
  value: string;
  label: string;
}

export interface AgentHarnessConfigField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'boolean' | 'select' | 'password';
  description?: string;
  placeholder?: string;
  options?: AgentHarnessConfigOption[];
  /** Para campos de tipo password: indica si ya hay un secreto guardado localmente. */
  hasValue?: boolean;
  min?: number;
  max?: number;
}

export interface AgentModelOption {
  /** Identificador único de la opción para selects (p. ej. provider::modelo). */
  id: string;
  label: string;
  providerID?: string;
  /** ID real del modelo en el proveedor (si difiere del id de opción). */
  modelId?: string;
}

export interface AgentConversation {
  id: string;
  harnessId: AgentHarnessId;
  title: string;
  summary: string;
  runState: AgentRunState;
  pinned: boolean;
  starred: boolean;
  archived: boolean;
  tags: string[];
  updateTime: string;
  outcome?: AgentTaskOutcome;
}

export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
}

export interface AgentRequestOption {
  id: string;
  label: string;
  description?: string;
  style?: 'primary' | 'danger' | 'neutral';
  kind: 'approve' | 'deny' | 'choice' | 'focus_pc' | 'always' | 'reject';
  value?: string;
  fieldKey?: string;
  multi?: boolean;
}

export interface AgentPendingRequest {
  id: string;
  harnessId: AgentHarnessId;
  harnessName: string;
  conversationId: string;
  conversationTitle: string;
  kind: 'command_approval' | 'question' | 'permission' | 'queued_message' | 'custom';
  title: string;
  detail?: string;
  options: AgentRequestOption[];
  createdAt: number;
}

export interface AgentCompletionNotification {
  id: string;
  harnessId: AgentHarnessId;
  harnessName: string;
  conversationId: string;
  conversationTitle: string;
  /** Ej.: "OpenCode terminó la tarea" */
  title: string;
  /** Ej.: "Conversación: Refactor de auth" */
  detail: string;
  outcome?: AgentTaskOutcome;
  finishedAt: number;
}

export interface AgentHarnessStatus {
  id: AgentHarnessId;
  name: string;
  subtitle: string;
  icon: string;
  enabled: boolean;
  available: boolean;
  connected: boolean;
  mode: string;
  detail: string;
  runningCount: number;
  conversationCount: number;
  capabilities: string[];
  /** Configuración no secreta del harness. */
  config: Record<string, AgentHarnessConfigValue>;
  /** Indica qué campos secretos tienen un valor guardado localmente (nunca el valor). */
  secretsSet: Record<string, boolean>;
  fields: AgentHarnessConfigField[];
  models: AgentModelOption[];
  agents: string[];
  selectedModel: string;
  selectedAgent: string;
  updatedAt: number;
}

export interface AgentsState {
  activeHarnessId: AgentHarnessId;
  harnesses: AgentHarnessStatus[];
  conversations: AgentConversation[];
  selectedConversationId: string | null;
  selectedMessages: AgentMessage[];
  notifications: AgentCompletionNotification[];
  pendingRequests: AgentPendingRequest[];
  updatedAt: number;
}

export const INITIAL_AGENTS_STATE: AgentsState = {
  activeHarnessId: 'antigravity',
  harnesses: [],
  conversations: [],
  selectedConversationId: null,
  selectedMessages: [],
  notifications: [],
  pendingRequests: [],
  updatedAt: 0,
};

/** Nombres legibles para los harness conocidos (usado por UI y notificaciones). */
export const AGENT_HARNESS_LABELS: Record<string, string> = {
  antigravity: 'Antigravity',
  opencode: 'OpenCode',
};
