import type { AntigravityConversation } from '@artag/contracts';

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
  createConversation(input: CreatePromptInput): Promise<AntigravityConversation>;
  updateConversation(
    conversationId: string,
    annotations: UpdateConversationInput
  ): Promise<AntigravityConversation>;
}
