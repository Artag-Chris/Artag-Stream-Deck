import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import {
  INITIAL_DAVINCI_STATE,
  type DaVinciEditOp,
  type DaVinciMarkerColor,
  type DaVinciPage,
  type DaVinciState,
  type DaVinciTransportAction,
} from '@artag/contracts';
import type { DaVinciPort } from '../../../../domain/ports/out/DaVinciPort.js';

const RESOLVE_CANDIDATE_PATHS = [
  'C:\\Program Files\\Blackmagic Design\\DaVinci Resolve\\Resolve.exe',
  'C:\\Program Files (x86)\\Blackmagic Design\\DaVinci Resolve\\Resolve.exe',
];

const PAGE_SHORTCUTS: Record<DaVinciPage, string> = {
  media: '+2',     // Shift+2
  cut: '+3',       // Shift+3
  edit: '+4',      // Shift+4
  fusion: '+5',    // Shift+5
  color: '+6',     // Shift+6
  fairlight: '+7', // Shift+7
  deliver: '+8',   // Shift+8
};

const TRANSPORT_SHORTCUTS: Record<DaVinciTransportAction, string> = {
  play_pause: ' ',
  stop: 'k',
  shuttle_back: 'j',
  shuttle_forward: 'l',
  prev_edit: '{UP}',
  next_edit: '{DOWN}',
  mark_in: 'i',
  mark_out: 'o',
};

const EDIT_SHORTCUTS: Record<DaVinciEditOp, string> = {
  razor: '^b',         // Ctrl+B
  undo: '^z',          // Ctrl+Z
  redo: '^+z',         // Ctrl+Shift+Z
  ripple_delete: '{BACKSPACE}',
  zoom_fit: '+z',      // Shift+Z
};

function findResolveExe(): string | null {
  for (const p of RESOLVE_CANDIDATE_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function isResolveRunning(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      'tasklist',
      ['/FI', 'IMAGENAME eq Resolve.exe', '/NH'],
      { windowsHide: true, timeout: 4000 },
      (err, stdout) => {
        if (err) {
          resolve(false);
          return;
        }
        resolve(stdout.toLowerCase().includes('resolve.exe'));
      }
    );
  });
}

function sendResolveKeys(keys: string): Promise<boolean> {
  // Whitelist-only SendKeys strings are passed via env var to avoid injection
  const script = `
    $ws = New-Object -ComObject WScript.Shell
    $p = Get-Process -Name "Resolve" -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $p) { exit 2 }
    $null = $ws.AppActivate($p.Id)
    Start-Sleep -Milliseconds 120
    $ws.SendKeys($env:ARTAG_DV_KEYS)
    exit 0
  `;
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        windowsHide: true,
        timeout: 5000,
        env: { ...process.env, ARTAG_DV_KEYS: keys },
      },
      (err) => resolve(!err)
    );
  });
}

/**
 * Local Windows adapter for DaVinci Resolve Free.
 * Uses process detection + focused SendKeys shortcuts so it works without Studio-only external scripting.
 */
export class LocalDaVinciAdapter implements DaVinciPort {
  private readonly exePath: string | null;

  constructor() {
    this.exePath = findResolveExe();
  }

  isInstalled(): boolean {
    return Boolean(this.exePath);
  }

  async getStatus(): Promise<DaVinciState> {
    const installed = this.isInstalled();
    const running = installed ? await isResolveRunning() : false;
    return {
      ...INITIAL_DAVINCI_STATE,
      installed,
      running,
      connected: running,
      updatedAt: Date.now(),
    };
  }

  async launch(): Promise<boolean> {
    if (!this.exePath) return false;
    try {
      const child = spawn(this.exePath, [], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.unref();
      return true;
    } catch {
      return false;
    }
  }

  async focus(): Promise<boolean> {
    return sendResolveKeys('');
  }

  async switchPage(page: DaVinciPage): Promise<boolean> {
    const keys = PAGE_SHORTCUTS[page];
    if (!keys) return false;
    return sendResolveKeys(keys);
  }

  async transport(action: DaVinciTransportAction): Promise<boolean> {
    const keys = TRANSPORT_SHORTCUTS[action];
    if (!keys) return false;
    return sendResolveKeys(keys);
  }

  async editOp(op: DaVinciEditOp): Promise<boolean> {
    const keys = EDIT_SHORTCUTS[op];
    if (!keys) return false;
    return sendResolveKeys(keys);
  }

  async addMarker(_color: DaVinciMarkerColor, _note?: string): Promise<boolean> {
    // 'm' places a marker at the current playhead in DaVinci Resolve
    return sendResolveKeys('m');
  }

  async startRender(): Promise<boolean> {
    // Switches to Deliver page (Shift+8) where the user can confirm/start render
    return sendResolveKeys('+8');
  }

  async captureStill(): Promise<boolean> {
    // Grab Still shortcut in Color page: Ctrl+Alt+G
    return sendResolveKeys('^%g');
  }
}
