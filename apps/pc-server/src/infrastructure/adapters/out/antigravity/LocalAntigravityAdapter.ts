import type { AntigravityConversation, AntigravityRunState } from '@artag/contracts';
import type {
  AntigravityPort,
  CreatePromptInput,
  UpdateConversationInput,
} from '../../../../domain/ports/out/AntigravityPort.js';

interface RawConversation {
  id?: string;
  metadata?: {
    tags?: string[];
  };
  annotations?: {
    title?: string;
    tags?: string[];
    archived?: boolean;
    pinned?: boolean;
    starred?: boolean;
  };
  state?: {
    summary?: string;
    runState?: string;
    updateTime?: string;
  };
}

function mapConversation(raw: RawConversation): AntigravityConversation {
  const rs = raw.state?.runState;
  const runState: AntigravityRunState =
    rs === 'RUN_STATE_RUNNING' || rs === 'RUN_STATE_IDLE' || rs === 'RUN_STATE_CANCELLING'
      ? rs
      : 'UNKNOWN';

  const title = raw.annotations?.title?.trim() || raw.state?.summary?.trim() || 'Sin título';
  const tags = Array.from(
    new Set([...(raw.metadata?.tags ?? []), ...(raw.annotations?.tags ?? [])])
  );

  return {
    id: raw.id || '',
    title,
    summary: raw.state?.summary?.trim() || '',
    runState,
    pinned: Boolean(raw.annotations?.pinned),
    starred: Boolean(raw.annotations?.starred),
    archived: Boolean(raw.annotations?.archived),
    tags,
    updateTime: raw.state?.updateTime || '',
  };
}

export class LocalAntigravityAdapter implements AntigravityPort {
  private readonly lsAddress: string;
  private readonly csrfToken: string;
  private readonly projectId: string;

  constructor(lsAddress?: string, csrfToken?: string, projectId?: string) {
    this.lsAddress = (lsAddress || process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
    this.csrfToken = (csrfToken || process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
    this.projectId = (projectId || process.env.ANTIGRAVITY_PROJECT_ID || '').trim();
  }

  isApiConfigured(): boolean {
    return Boolean(this.lsAddress && this.csrfToken);
  }

  private async callService<T>(method: string, body: Record<string, unknown>): Promise<T> {
    if (!this.isApiConfigured()) {
      throw new Error('ANTIGRAVITY_LS_ADDRESS o ANTIGRAVITY_CSRF_TOKEN no configurados');
    }

    const res = await fetch(`http://${this.lsAddress}/product.v1.ConversationService/${method}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': this.csrfToken,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`ConversationService.${method} HTTP ${res.status}: ${txt.slice(0, 120)}`);
    }

    return (await res.json()) as T;
  }

  async listConversations(pageSize = 30): Promise<AntigravityConversation[]> {
    const data = await this.callService<{ conversations?: RawConversation[] }>(
      'ListConversations',
      { pageSize, includeArchived: false }
    );
    return (data.conversations || []).map(mapConversation).filter((c) => Boolean(c.id));
  }

  async createConversation(input: CreatePromptInput): Promise<AntigravityConversation> {
    const body: Record<string, unknown> = {
      model: input.model || 'flash',
      tags: ['stream-deck'],
      prompt: [{ text: input.prompt }],
    };
    if (input.title) body.title = input.title;
    if (this.projectId) body.projectId = this.projectId;

    const data = await this.callService<{ conversation?: RawConversation }>(
      'CreateConversation',
      body
    );
    return mapConversation(data.conversation || {});
  }

  async updateConversation(
    conversationId: string,
    annotations: UpdateConversationInput
  ): Promise<AntigravityConversation> {
    const data = await this.callService<RawConversation>('UpdateConversation', {
      conversationId,
      annotations,
    });
    return mapConversation(data);
  }
}
