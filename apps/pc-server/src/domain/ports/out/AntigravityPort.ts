import type {
  AntigravityConversation,
  AntigravityMessage,
  AntigravityPendingPrompt,
  AntigravityPromptOption,
} from '@artag/contracts';

export interface CreatePromptInput {
  prompt: string;
  title?: string;
  model?: 'flash_lite' | 'flash' | 'pro';
}

export interface UpdateConversationInput {
  title?: string;
  pinned?: boolean;
  starred?: boolean;
  archived?: boolean;
}

export interface AntigravityPort {
  isApiConfigured(): boolean;
  listConversations(pageSize?: number): Promise<AntigravityConversation[]>;
  getConversationMessages(conversationId: string, limit?: number): Promise<AntigravityMessage[]>;
  sendPromptToActiveWindow(prompt: string): Promise<void>;
  createConversation(input: CreatePromptInput): Promise<AntigravityConversation>;
  updateConversation(
    conversationId: string,
    annotations: UpdateConversationInput
  ): Promise<AntigravityConversation>;
  getPendingPrompt?(
    conversationId: string,
    conversationTitle: string
  ): Promise<AntigravityPendingPrompt | null>;
  respondPendingPrompt?(
    kind: AntigravityPromptOption['kind'],
    value?: string
  ): Promise<void>;
}
