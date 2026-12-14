export type AntigravityActionType =
  | 'focus'
  | 'refresh'
  | 'select_conversation'
  | 'send_to_active_window'
  | 'create_prompt'
  | 'toggle_pin'
  | 'toggle_star'
  | 'archive'
  | 'dismiss_notification'
  | 'respond_pending_prompt';

export type AntigravityRunState =
  | 'RUN_STATE_IDLE'
  | 'RUN_STATE_RUNNING'
  | 'RUN_STATE_CANCELLING'
  | 'UNKNOWN';

export interface AntigravityMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
}

export interface AntigravityConversation {
  id: string;
  title: string;
  summary: string;
  runState: AntigravityRunState;
  pinned: boolean;
  starred: boolean;
  archived: boolean;
  tags: string[];
  updateTime: string;
}

export interface AntigravityNotification {
  id: string;
  conversationId: string;
  title: string;
  finishedAt: number;
}

export interface AntigravityPromptOption {
  id: string;
  label: string;
  description?: string;
  style?: 'primary' | 'danger' | 'neutral';
  kind: 'approve' | 'deny' | 'choice' | 'focus_pc';
  value?: string;
}

export interface AntigravityPendingPrompt {
  id: string;
  conversationId: string;
  conversationTitle: string;
  kind: 'command_approval' | 'question' | 'queued_message' | 'custom';
  title: string;
  detail?: string;
  options: AntigravityPromptOption[];
  createdAt: number;
}

export interface AntigravityState {
  apiAvailable: boolean;
  runningCount: number;
  conversations: AntigravityConversation[];
  selectedConversationId: string | null;
  selectedMessages: AntigravityMessage[];
  lastNotification: AntigravityNotification | null;
  pendingPrompt: AntigravityPendingPrompt | null;
  updatedAt: number;
}

export const INITIAL_ANTIGRAVITY_STATE: AntigravityState = {
  apiAvailable: false,
  runningCount: 0,
  conversations: [],
  selectedConversationId: null,
  selectedMessages: [],
  lastNotification: null,
  pendingPrompt: null,
  updatedAt: 0,
};
