export type AntigravityActionType =
  | 'focus'
  | 'refresh'
  | 'select_conversation'
  | 'send_to_active_window'
  | 'create_prompt'
  | 'toggle_pin'
  | 'toggle_star'
  | 'archive'
  | 'dismiss_notification';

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

export interface AntigravityState {
  apiAvailable: boolean;
  runningCount: number;
  conversations: AntigravityConversation[];
  selectedConversationId: string | null;
  selectedMessages: AntigravityMessage[];
  lastNotification: AntigravityNotification | null;
  updatedAt: number;
}

export const INITIAL_ANTIGRAVITY_STATE: AntigravityState = {
  apiAvailable: false,
  runningCount: 0,
  conversations: [],
  selectedConversationId: null,
  selectedMessages: [],
  lastNotification: null,
  updatedAt: 0,
};
