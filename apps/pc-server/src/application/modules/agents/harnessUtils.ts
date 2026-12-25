import type {
  AgentConversation,
  AgentMessage,
  AgentModelOption,
  AgentPendingRequest,
  AgentRunState,
  AgentTaskOutcome,
} from '@artag/contracts';
import type { AgentHarnessPort } from '../../../domain/ports/out/AgentHarnessPort.js';

export type AnnotationKey = 'pinned' | 'starred' | 'archived';

export interface HarnessRuntime {
  adapter: AgentHarnessPort;
  available: boolean;
  mode: string;
  detail: string;
  checked: boolean;
  updatedAt: number;
  conversations: AgentConversation[];
  models: AgentModelOption[];
  agents: string[];
  selectedConversationId: string | null;
  selectedMessages: AgentMessage[];
  selectedMessagesFor: string | null;
  previousRunStates: Map<string, AgentRunState>;
  pendingOutcome: Map<string, AgentTaskOutcome>;
  optimisticRunningAt: Map<string, number>;
  pendingRequests: AgentPendingRequest[];
  dismissedRequestIds: Set<string>;
  handlingRequestIds: Set<string>;
  processedClientMsgIds: Set<string>;
  sendChain: Promise<void>;
  pollTimer: ReturnType<typeof setTimeout> | null;
  quickPollTimer: ReturnType<typeof setTimeout> | null;
  polling: Promise<void> | null;
  unsubscribeEvents: (() => void) | null;
}

export interface HarnessModuleOptions {
  enableAutoPoll?: boolean;
  sendThrottleMs?: number;
}

export const MAX_NOTIFICATIONS = 20;
export const MAX_PENDING_REQUESTS_PER_HARNESS = 30;
export const MAX_DISMISSED_IDS = 500;
export const MAX_PROCESSED_MSG_IDS = 200;
export const OPTIMISTIC_RUNNING_WINDOW_MS = 2500;
export const RECONNECT_EXEMPT_KEYS = new Set([
  'model',
  'agent',
  'delivery',
  'pollIntervalMs',
  'enabled',
]);

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  return fallback;
}

export function messageDedupeKey(
  harnessId: string,
  conversationId: string | undefined,
  clientMsgId: string
): string {
  return `${harnessId}:${conversationId || ''}:${clientMsgId}`;
}

export function createInitialRuntime(adapter: AgentHarnessPort): HarnessRuntime {
  return {
    adapter,
    available: false,
    mode: 'unknown',
    detail: '',
    checked: false,
    updatedAt: 0,
    conversations: [],
    models: [],
    agents: [],
    selectedConversationId: null,
    selectedMessages: [],
    selectedMessagesFor: null,
    previousRunStates: new Map(),
    pendingOutcome: new Map(),
    optimisticRunningAt: new Map(),
    pendingRequests: [],
    dismissedRequestIds: new Set(),
    handlingRequestIds: new Set(),
    processedClientMsgIds: new Set(),
    sendChain: Promise.resolve(),
    pollTimer: null,
    quickPollTimer: null,
    polling: null,
    unsubscribeEvents: null,
  };
}
