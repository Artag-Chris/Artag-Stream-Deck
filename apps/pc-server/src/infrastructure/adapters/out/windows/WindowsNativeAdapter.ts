import fs from 'fs';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import type { MediaKeyName, WindowControlPort } from '../../../../domain/ports/out/WindowControlPort.js';

const MEDIA_VK: Record<MediaKeyName, number> = {
  vol_mute: 0xad,
  vol_down: 0xae,
  vol_up: 0xaf,
  next: 0xb0,
  prev: 0xb1,
  play_pause: 0xb3,
};

const PS_HELPER_INIT = `
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Diagnostics;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public class ArtagWin32 {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

  [DllImport("user32.dll")]
  public static extern int GetWindowTextLength(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool IsIconic(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [DllImport("kernel32.dll")]
  public static extern uint GetCurrentThreadId();

  [DllImport("user32.dll")]
  public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

  [DllImport("user32.dll")]
  public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  private static bool BringToFront(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return false;
    if (IsIconic(hWnd)) {
      ShowWindow(hWnd, 9); // SW_RESTORE
    } else {
      ShowWindow(hWnd, 5); // SW_SHOW
    }

    IntPtr fg = GetForegroundWindow();
    uint dummy;
    uint fgThread = GetWindowThreadProcessId(fg, out dummy);
    uint curThread = GetCurrentThreadId();
    uint targetThread = GetWindowThreadProcessId(hWnd, out dummy);

    bool attachedFg = false;
    bool attachedTarget = false;
    if (fgThread != curThread) attachedFg = AttachThreadInput(curThread, fgThread, true);
    if (targetThread != curThread) attachedTarget = AttachThreadInput(curThread, targetThread, true);

    // Send an Alt key tap trick if Windows blocks focus stealing
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    bool res = SetForegroundWindow(hWnd);

    if (attachedTarget) AttachThreadInput(curThread, targetThread, false);
    if (attachedFg) AttachThreadInput(curThread, fgThread, false);
    return res;
  }

  public static bool FocusByTitle(string[] hints) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      int len = GetWindowTextLength(hWnd);
      if (len <= 0) return true;
      var sb = new StringBuilder(len + 1);
      GetWindowText(hWnd, sb, sb.Capacity);
      string title = sb.ToString();
      foreach (string hint in hints) {
        if (!string.IsNullOrEmpty(hint) && title.IndexOf(hint, StringComparison.OrdinalIgnoreCase) >= 0) {
          found = hWnd;
          return false;
        }
      }
      return true;
    }, IntPtr.Zero);

    if (found != IntPtr.Zero) {
      return BringToFront(found);
    }
    return false;
  }

  public static bool FocusByProcess(string[] procNames) {
    foreach (string name in procNames) {
      var procs = Process.GetProcessesByName(name);
      foreach (var p in procs) {
        if (p.MainWindowHandle != IntPtr.Zero) {
          return BringToFront(p.MainWindowHandle);
        }
      }
    }
    return false;
  }

  public static void SendMedia(byte vk, int repeat) {
    for (int i = 0; i < repeat; i++) {
      keybd_event(vk, 0, 0, UIntPtr.Zero);
      keybd_event(vk, 0, 2, UIntPtr.Zero);
    }
  }
}
"@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Write-Output "__READY__"
`;

interface QueuedCommand {
  script: string;
  marker: string;
  resolve: (output: string) => void;
  reject: (err: Error) => void;
}

export class WindowsNativeAdapter implements WindowControlPort {
  private ps: ChildProcessWithoutNullStreams | null = null;
  private ready = false;
  private readyPromise: Promise<void> | null = null;
  private buffer = '';
  private queue: QueuedCommand[] = [];
  private active: QueuedCommand | null = null;
  private counter = 0;

  constructor(private readonly preferredBrowserPath?: string) {}

  private ensureProcess(): Promise<void> {
    if (this.ps && !this.ps.killed && this.readyPromise) {
      return this.readyPromise;
    }

    this.ready = false;
    this.buffer = '';

    this.ps = spawn('powershell.exe', [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-Command',
      '-',
    ]);

    this.readyPromise = new Promise<void>((resolve, reject) => {
      const proc = this.ps!;
      let resolved = false;

      proc.stdout.on('data', (chunk: Buffer) => {
        this.buffer += chunk.toString('utf8');
        let idx: number;
        while ((idx = this.buffer.indexOf('\n')) !== -1) {
          const line = this.buffer.slice(0, idx).replace(/\r$/, '');
          this.buffer = this.buffer.slice(idx + 1);

          if (!resolved && line === '__READY__') {
            resolved = true;
            this.ready = true;
            resolve();
            this.pumpQueue();
            continue;
          }

          if (this.active) {
            if (line.startsWith(this.active.marker)) {
              const payload = line.slice(this.active.marker.length);
              const done = this.active;
              this.active = null;
              done.resolve(payload);
              this.pumpQueue();
            }
          }
        }
      });

      proc.on('exit', () => {
        this.ready = false;
        this.ps = null;
        this.readyPromise = null;
        if (!resolved) {
          reject(new Error('WindowsNativeAdapter PowerShell exited before ready'));
        }
        if (this.active) {
          this.active.reject(new Error('PowerShell helper exited'));
          this.active = null;
        }
      });

      proc.stdin.write(PS_HELPER_INIT + '\n');
    });

    return this.readyPromise;
  }

  private pumpQueue(): void {
    if (!this.ready || !this.ps || this.active || this.queue.length === 0) return;
    const next = this.queue.shift()!;
    this.active = next;
    const wrapped = `
try {
  $__res = & { ${next.script} }
  Write-Output ("${next.marker}" + ($__res -join ""))
} catch {
  Write-Output ("${next.marker}__ERR__:" + $_.Exception.Message)
}
`;
    this.ps.stdin.write(wrapped + '\n');
  }

  private async runCommand(script: string): Promise<string> {
    await this.ensureProcess();
    return new Promise<string>((resolve, reject) => {
      const marker = `__ARTAG_${++this.counter}__:`;
      this.queue.push({
        script,
        marker,
        resolve: (out) => {
          if (out.startsWith('__ERR__:')) {
            reject(new Error(out.slice('__ERR__:'.length)));
          } else {
            resolve(out);
          }
        },
        reject,
      });
      this.pumpQueue();
    });
  }

  private escapePs(str: string): string {
    return str.replace(/'/g, "''");
  }

  async focusWindowByTitle(titleSubstrings: string[]): Promise<boolean> {
    if (titleSubstrings.length === 0) return false;
    const arr = titleSubstrings.map((s) => `'${this.escapePs(s)}'`).join(',');
    const out = await this.runCommand(`[ArtagWin32]::FocusByTitle([string[]]@(${arr}))`);
    return out.trim().toLowerCase() === 'true';
  }

  async focusWindowByProcess(processNames: string[]): Promise<boolean> {
    if (processNames.length === 0) return false;
    const arr = processNames.map((s) => `'${this.escapePs(s)}'`).join(',');
    const out = await this.runCommand(`[ArtagWin32]::FocusByProcess([string[]]@(${arr}))`);
    return out.trim().toLowerCase() === 'true';
  }

  async openUrl(url: string): Promise<void> {
    const safeUrl = this.escapePs(url);
    if (this.preferredBrowserPath && fs.existsSync(this.preferredBrowserPath)) {
      const safeBrowser = this.escapePs(this.preferredBrowserPath);
      await this.runCommand(`Start-Process -FilePath '${safeBrowser}' -ArgumentList '${safeUrl}'; 'OK'`);
      return;
    }
    await this.runCommand(`Start-Process -FilePath '${safeUrl}'; 'OK'`);
  }

  async sendMediaKey(key: MediaKeyName): Promise<void> {
    const vk = MEDIA_VK[key];
    const repeat = key === 'vol_up' || key === 'vol_down' ? 2 : 1;
    await this.runCommand(`[ArtagWin32]::SendMedia(${vk}, ${repeat}); 'OK'`);
  }

  dispose(): void {
    if (this.ps && !this.ps.killed) {
      this.ps.kill();
    }
    this.ps = null;
    this.ready = false;
  }
}
