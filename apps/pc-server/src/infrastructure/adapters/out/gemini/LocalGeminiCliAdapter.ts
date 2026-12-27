import { execFile, spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import type {
  AgentConversation,
  AgentMessage,
  AgentModelOption,
} from '@artag/contracts';
import type {
  AgentHarnessPort,
  AgentRuntimeStatus,
  CreateAgentConversationInput,
  SendAgentPromptInput,
} from '../../../../domain/ports/out/AgentHarnessPort.js';
import { writeSecretJsonAtomic } from '../../../utils/secureFile.js';

interface StoredGeminiThread {
  conversation: AgentConversation;
  messages: AgentMessage[];
}

export type GeminiRunner = (
  prompt: string,
  opts: { model?: string; cwd?: string; onSpawn?: (child: ChildProcess) => void }
) => Promise<{ ok: boolean; output: string; error?: string }>;

const DEFAULT_MODELS: AgentModelOption[] = [
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Free)', providerID: 'google', modelId: 'gemini-2.5-flash' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Free)', providerID: 'google', modelId: 'gemini-2.5-pro' },
];

function resolveGeminiBin(): string {
  const appData = process.env.APPDATA || '';
  const winCmd = appData ? path.join(appData, 'npm', 'gemini.cmd') : '';
  if (process.platform === 'win32' && winCmd && fs.existsSync(winCmd)) {
    return winCmd;
  }
  return 'gemini';
}

function defaultRunner(
  prompt: string,
  opts: { model?: string; cwd?: string; onSpawn?: (child: ChildProcess) => void }
): Promise<{ ok: boolean; output: string; error?: string }> {
  return new Promise((resolve) => {
    const bin = resolveGeminiBin();
    const args = ['--skip-trust', '-p', prompt];
    if (opts.model) args.push('-m', opts.model);

    const isCmd = process.platform === 'win32' && /\.cmd$/i.test(bin);
    const child = spawn(bin, args, {
      cwd: opts.cwd || process.cwd(),
      env: { ...process.env, GEMINI_CLI_TRUST_WORKSPACE: 'true' },
      shell: isCmd,
      windowsHide: true,
    });
    opts.onSpawn?.(child);

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      resolve({ ok: false, output: stdout.trim(), error: 'Gemini CLI excedió el tiempo límite (120s)' });
    }, 120000);

    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, output: '', error: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ ok: true, output: stdout.trim() || '(Sin respuesta de texto)' });
      } else {
        resolve({
          ok: false,
          output: stdout.trim(),
          error: (stderr || stdout || `Gemini CLI terminó con código ${code}`).trim().slice(0, 400),
        });
      }
    });
  });
}

export class LocalGeminiCliAdapter implements AgentHarnessPort {
  readonly id = 'gemini-cli';
  readonly name = 'Gemini CLI';
  readonly subtitle = 'Google Gemini CLI (free tier local)';
  readonly icon = 'agents';

  private readonly storePath: string;
  private readonly runner: GeminiRunner;
  private threads = new Map<string, StoredGeminiThread>();
  private activeProcs = new Map<string, ChildProcess>();
  private selectedModel = 'gemini-2.5-flash';
  private installedCache: { checkedAt: number; available: boolean } = { checkedAt: 0, available: false };

  constructor(opts: { storePath?: string; runner?: GeminiRunner } = {}) {
    const appData = process.env.APPDATA || process.cwd();
    this.storePath = opts.storePath || path.join(appData, 'ArtagStreamDeck', 'gemini-cli-threads.json');
    this.runner = opts.runner || defaultRunner;
    this.loadThreads();
  }

  getCapabilities(): string[] {
    return ['conversations', 'messages', 'send_prompt', 'create_conversation', 'models', 'interrupt'];
  }

  private loadThreads(): void {
    try {
      if (!fs.existsSync(this.storePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.storePath, 'utf8')) as StoredGeminiThread[];
      if (Array.isArray(raw)) {
        for (const t of raw) {
          if (t?.conversation?.id) this.threads.set(t.conversation.id, t);
        }
      }
    } catch {
      // ignore corrupted cache
    }
  }

  private saveThreads(): void {
    try {
      writeSecretJsonAtomic(this.storePath, Array.from(this.threads.values()).slice(0, 50));
    } catch {
      // best effort
    }
  }

  private async checkInstalled(): Promise<boolean> {
    if (this.runner !== defaultRunner) return true;
    if (Date.now() - this.installedCache.checkedAt < 30000) {
      return this.installedCache.available;
    }
    const bin = resolveGeminiBin();
    const available = await new Promise<boolean>((resolve) => {
      execFile(
        bin,
        ['--version'],
        { shell: process.platform === 'win32' && /\.cmd$/i.test(bin), timeout: 5000, windowsHide: true },
        (err) => resolve(!err)
      );
    });
    this.installedCache = { checkedAt: Date.now(), available };
    return available;
  }

  async getRuntimeStatus(): Promise<AgentRuntimeStatus> {
    const available = await this.checkInstalled();
    if (!available) {
      return {
        available: false,
        mode: 'offline',
        detail: 'Gemini CLI no encontrado (npm i -g @google/gemini-cli)',
      };
    }
    const running = this.activeProcs.size;
    return {
      available: true,
      mode: 'cli',
      detail: running > 0 ? `Ejecutando ${running} tarea${running > 1 ? 's' : ''}` : `Listo (${this.selectedModel})`,
    };
  }

  async listModels(): Promise<AgentModelOption[]> {
    return DEFAULT_MODELS.map((m) => ({ ...m }));
  }

  async setModel(model: string): Promise<void> {
    if (model.trim()) this.selectedModel = model.trim();
  }

  async listConversations(limit = 30): Promise<AgentConversation[]> {
    return Array.from(this.threads.values())
      .map((t) => ({ ...t.conversation }))
      .sort((a, b) => b.updateTime.localeCompare(a.updateTime))
      .slice(0, limit);
  }

  async getMessages(conversationId: string, limit = 80): Promise<AgentMessage[]> {
    const thread = this.threads.get(conversationId);
    if (!thread) return [];
    return thread.messages.slice(-limit).map((m) => ({ ...m }));
  }

  async createConversation(input: CreateAgentConversationInput): Promise<AgentConversation> {
    const id = `gem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    const conv: AgentConversation = {
      id,
      harnessId: this.id,
      title: input.title?.trim() || input.prompt.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Gemini CLI',
      summary: 'Ejecutando...',
      runState: 'running',
      pinned: false,
      starred: false,
      archived: false,
      tags: [],
      updateTime: now,
    };
    this.threads.set(id, { conversation: conv, messages: [] });
    if (input.model) this.selectedModel = input.model;
    this.saveThreads();
    await this.runTurn(id, input.prompt);
    return { ...(this.threads.get(id)?.conversation || conv) };
  }

  async sendPrompt(input: SendAgentPromptInput): Promise<void> {
    const id = input.conversationId && this.threads.has(input.conversationId)
      ? input.conversationId
      : (await this.createConversation({ prompt: input.prompt })).id;
    if (input.conversationId && this.threads.has(input.conversationId)) {
      await this.runTurn(id, input.prompt);
    }
  }

  private async runTurn(conversationId: string, prompt: string): Promise<void> {
    const thread = this.threads.get(conversationId);
    if (!thread) return;
    const now = new Date().toISOString();
    thread.messages.push({
      id: `m_${Date.now()}_u`,
      role: 'user',
      text: prompt,
      createdAt: now,
    });
    thread.conversation.runState = 'running';
    thread.conversation.updateTime = now;
    this.saveThreads();

    const res = await this.runner(prompt, {
      model: this.selectedModel,
      onSpawn: (child) => this.activeProcs.set(conversationId, child),
    });
    this.activeProcs.delete(conversationId);

    const doneAt = new Date().toISOString();
    const replyText = res.ok ? res.output : `Error: ${res.error || 'fallo desconocido'}`;
    thread.messages.push({
      id: `m_${Date.now()}_a`,
      role: 'assistant',
      text: replyText,
      createdAt: doneAt,
    });
    thread.conversation.runState = 'idle';
    thread.conversation.outcome = res.ok ? 'succeeded' : 'failed';
    thread.conversation.summary = replyText.replace(/\s+/g, ' ').slice(0, 120);
    thread.conversation.updateTime = doneAt;
    this.saveThreads();

    if (!res.ok) {
      throw new Error(res.error || 'Error ejecutando Gemini CLI');
    }
  }

  async interrupt(conversationId: string): Promise<void> {
    const child = this.activeProcs.get(conversationId);
    if (child) {
      try {
        child.kill();
      } catch {
        // ignore
      }
      this.activeProcs.delete(conversationId);
    }
    const thread = this.threads.get(conversationId);
    if (thread) {
      thread.conversation.runState = 'idle';
      thread.conversation.outcome = 'interrupted';
      thread.conversation.updateTime = new Date().toISOString();
      this.saveThreads();
    }
  }

  dispose(): void {
    for (const child of this.activeProcs.values()) {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }
    this.activeProcs.clear();
  }
}
