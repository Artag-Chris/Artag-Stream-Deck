import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import type {
  AntigravityConversation,
  AntigravityMessage,
  AntigravityPendingPrompt,
  AntigravityPromptOption,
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
  status?: string;
  created_at?: string;
  content?: string;
  tool_calls?: unknown[];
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

  private hasRemoteService(): boolean {
    return Boolean(this.lsAddress && this.csrfToken);
  }

  isApiConfigured(): boolean {
    return this.hasRemoteService() || fs.existsSync(this.brainDir);
  }

  private async callService<T>(method: string, body: Record<string, unknown>): Promise<T> {
    if (!this.hasRemoteService()) {
      throw new Error('Esta acción requiere iniciar el servidor desde una sesión activa de Antigravity');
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

  private listLocalConversations(pageSize = 30): AntigravityConversation[] {
    if (!fs.existsSync(this.brainDir)) return [];

    try {
      const entries = fs
        .readdirSync(this.brainDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => {
          const transcriptPath = path.join(
            this.brainDir,
            d.name,
            '.system_generated',
            'logs',
            'transcript.jsonl'
          );
          if (!fs.existsSync(transcriptPath)) return null;
          const stat = fs.statSync(transcriptPath);
          return { id: d.name, transcriptPath, mtimeMs: stat.mtimeMs };
        })
        .filter((x): x is { id: string; transcriptPath: string; mtimeMs: number } => x !== null)
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, pageSize);

      const now = Date.now();
      const conversations: AntigravityConversation[] = [];

      for (const entry of entries) {
        let title = `Conversación ${entry.id.slice(0, 8)}`;
        let summary = '';
        let runState: AntigravityRunState = 'RUN_STATE_IDLE';

        try {
          const raw = fs.readFileSync(entry.transcriptPath, 'utf8');
          const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);

          // First user request -> readable title
          for (const line of lines) {
            if (!line.includes('USER_EXPLICIT')) continue;
            try {
              const item = JSON.parse(line) as RawTranscriptLine;
              if (item.type === 'USER_INPUT' && item.source === 'USER_EXPLICIT' && item.content) {
                const req = extractUserRequest(item.content).replace(/\s+/g, ' ').trim();
                if (req) {
                  title = req.length > 56 ? req.slice(0, 56) + '…' : req;
                  break;
                }
              }
            } catch {
              // ignore
            }
          }

          // Inspect last few lines for summary and inferred runState
          const tail = lines.slice(-6);
          let lastLine: RawTranscriptLine | null = null;
          for (let i = tail.length - 1; i >= 0; i--) {
            try {
              const item = JSON.parse(tail[i]) as RawTranscriptLine;
              if (!lastLine) lastLine = item;
              if (!summary && item.type === 'PLANNER_RESPONSE' && item.content?.trim()) {
                const clean = item.content.replace(/\s+/g, ' ').trim();
                summary = clean.length > 90 ? clean.slice(0, 90) + '…' : clean;
              }
            } catch {
              // ignore
            }
          }

          const isRecent = now - entry.mtimeMs < 90_000;
          if (isRecent && lastLine) {
            const isFinalReply =
              lastLine.type === 'PLANNER_RESPONSE' &&
              Boolean(lastLine.content?.trim()) &&
              (!Array.isArray(lastLine.tool_calls) || lastLine.tool_calls.length === 0);
            if (!isFinalReply) {
              runState = 'RUN_STATE_RUNNING';
            }
          }
        } catch {
          // ignore unreadable transcript
        }

        conversations.push({
          id: entry.id,
          title,
          summary,
          runState,
          pinned: false,
          starred: false,
          archived: false,
          tags: ['local'],
          updateTime: new Date(entry.mtimeMs).toISOString(),
        });
      }

      return conversations;
    } catch {
      return [];
    }
  }

  async listConversations(pageSize = 30): Promise<AntigravityConversation[]> {
    if (this.hasRemoteService()) {
      try {
        const data = await this.callService<{ conversations?: RawConversation[] }>(
          'ListConversations',
          { pageSize, includeArchived: false }
        );
        return (data.conversations || []).map(mapConversation).filter((c) => Boolean(c.id));
      } catch {
        // Fallback to local brain transcripts if the LS address expired after restart
      }
    }
    return this.listLocalConversations(pageSize);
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
Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public class AgPromptSender {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }

  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X, Y; }

  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT pt);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);

  public static void ClickAndPasteSend() {
    var procs = Process.GetProcessesByName("Antigravity");
    IntPtr hWnd = IntPtr.Zero;
    foreach (var p in procs) {
      if (p.MainWindowHandle != IntPtr.Zero) { hWnd = p.MainWindowHandle; break; }
    }
    if (hWnd == IntPtr.Zero) throw new Exception("Ventana de Antigravity no encontrada");

    if (IsIconic(hWnd)) ShowWindow(hWnd, 9);
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(hWnd);
    Thread.Sleep(220);

    RECT r;
    POINT orig;
    GetCursorPos(out orig);
    if (GetWindowRect(hWnd, out r)) {
      int w = r.Right - r.Left;
      int targetX = r.Left + (int)(w * 0.56);
      int targetY = r.Bottom - 85;
      SetCursorPos(targetX, targetY);
      Thread.Sleep(40);
      mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
      mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
      Thread.Sleep(120);
    }

    // Ctrl + V
    keybd_event(0x11, 0, 0, UIntPtr.Zero);
    keybd_event(0x56, 0, 0, UIntPtr.Zero);
    keybd_event(0x56, 0, 2, UIntPtr.Zero);
    keybd_event(0x11, 0, 2, UIntPtr.Zero);
    Thread.Sleep(180);

    // Enter
    keybd_event(0x0D, 0, 0, UIntPtr.Zero);
    keybd_event(0x0D, 0, 2, UIntPtr.Zero);
    Thread.Sleep(80);

    SetCursorPos(orig.X, orig.Y);
  }
}
"@
$bytes = [System.Convert]::FromBase64String('${b64}')
$text = [System.Text.Encoding]::UTF8.GetString($bytes)
Set-Clipboard -Value $text
[AgPromptSender]::ClickAndPasteSend()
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

  async getPendingPrompt(
    conversationId: string,
    conversationTitle: string
  ): Promise<AntigravityPendingPrompt | null> {
    if (!conversationId) return null;
    const transcriptPath = path.join(
      this.brainDir,
      conversationId,
      '.system_generated',
      'logs',
      'transcript.jsonl'
    );
    if (!fs.existsSync(transcriptPath)) return null;

    try {
      const raw = fs.readFileSync(transcriptPath, 'utf8');
      const lines = raw.trim().split('\n').slice(-12);
      if (lines.length === 0) return null;

      // Buscar la última línea con tool_calls que aún no tenga respuesta posterior
      for (let i = lines.length - 1; i >= 0; i--) {
        let parsed: RawTranscriptLine;
        try {
          parsed = JSON.parse(lines[i]) as RawTranscriptLine;
        } catch {
          continue;
        }

        const statusUpper = (parsed.status || '').toUpperCase();
        const isPendingStatus =
          statusUpper.includes('WAIT') ||
          statusUpper.includes('PENDING') ||
          statusUpper.includes('CONFIRM') ||
          statusUpper.includes('APPROVAL');

        const toolCalls = Array.isArray(parsed.tool_calls) ? parsed.tool_calls : [];
        if (toolCalls.length === 0 && !isPendingStatus) {
          // Si ya hay un paso posterior de usuario o asistente finalizado, no hay prompt pendiente
          if (parsed.source === 'user' || (parsed.source === 'assistant' && parsed.content)) {
            return null;
          }
          continue;
        }

        for (let tcIdx = toolCalls.length - 1; tcIdx >= 0; tcIdx--) {
          const call = toolCalls[tcIdx] as Record<string, unknown>;
          const name = String(call.name || call.tool_name || '');
          const args = (call.args || call.arguments || {}) as Record<string, unknown>;
          const callId = String(call.id || call.call_id || tcIdx);

          if (name === 'ask_question' && Array.isArray(args.questions) && args.questions.length > 0) {
            const q = args.questions[0] as { question?: string; options?: string[] };
            const opts: AntigravityPromptOption[] = (q.options || []).map((opt, idx) => ({
              id: `opt_${idx}`,
              label: opt,
              style: idx === 0 ? 'primary' : 'neutral',
              kind: 'choice',
              value: opt,
            }));
            if (opts.length > 0) {
              return {
                id: `prompt_${conversationId.slice(0, 8)}_${parsed.step_index ?? i}_${callId}`,
                conversationId,
                conversationTitle,
                kind: 'question',
                title: 'Antigravity necesita tu respuesta',
                detail: q.question || 'Elige una opción para continuar:',
                options: opts,
                createdAt: Date.now(),
              };
            }
          }

          if (name === 'run_command' && (isPendingStatus || i === lines.length - 1)) {
            const cmd = String(args.CommandLine || args.command || '').trim();
            const summary = String(args.toolSummary || 'Ejecutar comando en el PC');
            if (cmd) {
              const cmdSig = Buffer.from(cmd).toString('base64').slice(0, 10);
              return {
                id: `cmd_${conversationId.slice(0, 8)}_${parsed.step_index ?? i}_${callId}_${cmdSig}`,
                conversationId,
                conversationTitle,
                kind: 'command_approval',
                title: summary,
                detail: cmd,
                options: [
                  {
                    id: 'approve',
                    label: '✅ Aprobar y Ejecutar',
                    style: 'primary',
                    kind: 'approve',
                  },
                  {
                    id: 'deny',
                    label: '✕ Rechazar',
                    style: 'danger',
                    kind: 'deny',
                  },
                  {
                    id: 'focus',
                    label: '🖥️ Enfocar PC',
                    style: 'neutral',
                    kind: 'focus_pc',
                  },
                ],
                createdAt: Date.now(),
              };
            }
          }
        }
      }
    } catch {
      // ignore read/parse race while transcript is being written
    }
    return null;
  }

  async respondPendingPrompt(
    kind: AntigravityPromptOption['kind'],
    value?: string
  ): Promise<void> {
    if (kind === 'choice' && value) {
      await this.sendPromptToActiveWindow(value);
      return;
    }

    if (kind === 'focus_pc') {
      await runPs(`
$p = Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($p) {
  Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class AgFoc { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n); }'
  [AgFoc]::ShowWindow($p.MainWindowHandle, 9) | Out-Null
  [AgFoc]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
}
`);
      return;
    }

    // approve -> Alt+Enter en la ventana enfocada de Antigravity; deny -> Escape
    const keyCode = kind === 'approve' ? '0x0D' : '0x1B';
    const useAlt = kind === 'approve' ? 'true' : 'false';
    await runPs(`
Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
public class AgKeyResponder {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  public static void SendResponse(byte vk, bool withAlt) {
    var procs = Process.GetProcessesByName("Antigravity");
    IntPtr hWnd = IntPtr.Zero;
    foreach (var p in procs) { if (p.MainWindowHandle != IntPtr.Zero) { hWnd = p.MainWindowHandle; break; } }
    if (hWnd == IntPtr.Zero) throw new Exception("Ventana de Antigravity no encontrada");
    if (IsIconic(hWnd)) ShowWindow(hWnd, 9);
    SetForegroundWindow(hWnd);
    Thread.Sleep(220);
    if (withAlt) keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 2, UIntPtr.Zero);
    if (withAlt) keybd_event(0x12, 0, 2, UIntPtr.Zero);
  }
}
"@
[AgKeyResponder]::SendResponse(${keyCode}, $${useAlt})
`);
  }
}
