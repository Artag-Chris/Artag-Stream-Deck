import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import type {
  AntigravityConversation,
  AntigravityMessage,
  AntigravityRunState,
} from '@artag/contracts';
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

interface RawTranscriptLine {
  step_index?: number;
  source?: string;
  type?: string;
  created_at?: string;
  content?: string;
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

function extractUserRequest(content: string): string {
  const match = content.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/);
  if (match) return match[1].trim();
  return content.trim();
}

function runPs(script: string, timeout = 8000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
      { timeout },
      (err, stdout, stderr) => {
        if (err) reject(new Error(stderr || err.message));
        else resolve(stdout.trim());
      }
    );
  });
}

export class LocalAntigravityAdapter implements AntigravityPort {
  private readonly lsAddress: string;
  private readonly csrfToken: string;
  private readonly projectId: string;
  private readonly brainDir: string;

  constructor(lsAddress?: string, csrfToken?: string, projectId?: string) {
    this.lsAddress = (lsAddress || process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
    this.csrfToken = (csrfToken || process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
    this.projectId = (projectId || process.env.ANTIGRAVITY_PROJECT_ID || '').trim();
    this.brainDir = path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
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

  async getConversationMessages(conversationId: string, limit = 25): Promise<AntigravityMessage[]> {
    const safeId = conversationId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeId) return [];

    const transcriptPath = path.join(
      this.brainDir,
      safeId,
      '.system_generated',
      'logs',
      'transcript.jsonl'
    );
    if (!fs.existsSync(transcriptPath)) return [];

    try {
      const raw = fs.readFileSync(transcriptPath, 'utf8');
      const lines = raw.split(/\r?\n/);
      const messages: AntigravityMessage[] = [];

      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const item = JSON.parse(line) as RawTranscriptLine;
          if (item.type === 'USER_INPUT' && item.source === 'USER_EXPLICIT' && item.content) {
            const text = extractUserRequest(item.content);
            if (text) {
              messages.push({
                id: `u_${item.step_index ?? messages.length}`,
                role: 'user',
                text: text.slice(0, 2000),
                createdAt: item.created_at || '',
              });
            }
          } else if (item.type === 'PLANNER_RESPONSE' && item.content && item.content.trim()) {
            messages.push({
              id: `a_${item.step_index ?? messages.length}`,
              role: 'assistant',
              text: item.content.trim().slice(0, 3500),
              createdAt: item.created_at || '',
            });
          }
        } catch {
          // Ignore malformed line
        }
      }

      return messages.slice(-limit);
    } catch {
      return [];
    }
  }

  async sendPromptToActiveWindow(prompt: string): Promise<void> {
    const b64 = Buffer.from(prompt, 'utf8').toString('base64');
    const ps = `
Add-Type -AssemblyName System.Windows.Forms
$bytes = [System.Convert]::FromBase64String('${b64}')
$text = [System.Text.Encoding]::UTF8.GetString($bytes)
Set-Clipboard -Value $text
Start-Sleep -Milliseconds 220
[System.Windows.Forms.SendKeys]::SendWait('^v')
Start-Sleep -Milliseconds 120
[System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
`;
    await runPs(ps);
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
